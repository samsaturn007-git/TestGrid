package dev.testgrid.api.visual;

import dev.testgrid.api.artifact.ArtifactKind;
import dev.testgrid.api.artifact.ArtifactRejectedException;
import dev.testgrid.api.artifact.ArtifactStore;
import dev.testgrid.api.artifact.ArtifactValidatingStream;
import dev.testgrid.api.common.Hashing;
import dev.testgrid.api.common.LogContext;
import dev.testgrid.api.internal.AttemptRepository.LockedAttempt;
import dev.testgrid.api.internal.AttemptService;
import dev.testgrid.api.problem.ApiProblemException;
import dev.testgrid.api.problem.FieldError;
import dev.testgrid.api.problem.ProblemType;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * {@code POST /internal/v1/attempts/{id}/snapshots} (PRD-14 FR-2, FR-3, ADR-008). Like an artifact
 * upload, in three steps so no lock is held while the image is read, decoded and compared:
 *
 * <ol>
 *   <li>a short transaction checks the lease, the case key and the quota, and reads the baseline
 *       active for the key at this moment;
 *   <li>outside any transaction: validate and decode the PNG, compare it with that baseline, and
 *       store the capture and the diff image unless it matched;
 *   <li>a second transaction checks the lease again and records the comparison.
 * </ol>
 *
 * A comparison is made against the baseline read in step 1; an approval that lands between steps 1
 * and 3 doesn't change it, and the comparison names the baseline it used. A retried upload of the
 * same snapshot returns the comparison already recorded.
 */
@Service
public class VisualCaptureService {

  private static final Logger log = LoggerFactory.getLogger(VisualCaptureService.class);

  /** What the worker says about the capture; every field already matched its pattern. */
  public record Capture(
      String caseKey, String snapshotName, String viewport, String browserVersion) {}

  public record Captured(VisualRepository.Comparison comparison, boolean created) {}

  @FunctionalInterface
  public interface Body {
    InputStream open() throws IOException;
  }

  private record Admitted(
      LockedAttempt attempt,
      VisualRepository.AttemptContext context,
      Optional<VisualRepository.Comparison> existing,
      Optional<VisualRepository.Baseline> baseline) {}

  private record Evaluated(
      VisualOutcome outcome, Integer diffPixels, boolean sizeMismatch, BufferedImage diffImage) {}

  private final AttemptService attempts;
  private final VisualRepository visual;
  private final ArtifactStore store;
  private final VisualProperties properties;
  private final TransactionTemplate tx;

  public VisualCaptureService(
      AttemptService attempts,
      VisualRepository visual,
      ArtifactStore store,
      VisualProperties properties,
      TransactionTemplate tx) {
    this.attempts = attempts;
    this.visual = visual;
    this.store = store;
    this.properties = properties;
    this.tx = tx;
  }

  public Captured capture(UUID attemptId, String leaseToken, Capture capture, Body body)
      throws IOException {
    Admitted admitted = tx.execute(s -> admit(attemptId, leaseToken, capture, true));
    if (admitted.existing().isPresent()) {
      return new Captured(admitted.existing().get(), false);
    }

    byte[] bytes;
    try (InputStream part = body.open()) {
      bytes = new ArtifactValidatingStream(part, ArtifactKind.SCREENSHOT).readAllBytes();
    }
    BufferedImage current = decode(bytes);
    Optional<VisualRepository.Baseline> baseline = admitted.baseline();
    Evaluated result = evaluate(baseline, current, capture.browserVersion());

    List<String> stored = new ArrayList<>();
    try {
      String currentKey = null;
      String diffKey = null;
      if (result.outcome() != VisualOutcome.MATCH) {
        currentKey = put(bytes, stored);
        if (result.diffImage() != null) {
          diffKey = put(VisualImages.encodePng(result.diffImage()), stored);
        }
      }
      var row =
          new VisualRepository.NewComparison(
              admitted.context(),
              attemptId,
              capture.caseKey(),
              capture.snapshotName(),
              capture.viewport(),
              capture.browserVersion(),
              baseline.map(VisualRepository.Baseline::id).orElse(null),
              result.outcome(),
              current.getWidth(),
              current.getHeight(),
              result.diffPixels(),
              result.sizeMismatch(),
              properties.pixelThreshold(),
              properties.maxDiffRatio(),
              currentKey,
              HexFormat.of().formatHex(Hashing.sha256(bytes)),
              bytes.length,
              diffKey);
      Captured captured =
          tx.execute(s -> {
            Admitted again = admit(attemptId, leaseToken, capture, false);
            Optional<UUID> id = visual.insertComparison(row);
            if (id.isEmpty()) {
              // A concurrent retry of this upload recorded it first.
              return new Captured(again.existing().orElseThrow(), false);
            }
            return new Captured(
                visual.comparison(row.context().projectId(), id.get(), false).orElseThrow(), true);
          });
      if (!captured.created()) {
        deleteQuietly(stored);
      } else {
        logCaptured(admitted, captured.comparison());
      }
      return captured;
    } catch (RuntimeException | IOException e) {
      deleteQuietly(stored);
      throw e;
    }
  }

  /**
   * FR-3 / ADR-008: a different browser version makes the pixels no evidence either way, so it is
   * VERSION_MISMATCH whatever they say (the diff is still drawn for the reviewer). Otherwise a size
   * change is a DIFF, and a count within maxDiffRatio of the pixels is a MATCH.
   */
  Evaluated evaluate(
      Optional<VisualRepository.Baseline> baseline, BufferedImage current, String browserVersion)
      throws IOException {
    if (baseline.isEmpty()) {
      return new Evaluated(VisualOutcome.NO_BASELINE, null, false, null);
    }
    BufferedImage expected = load(baseline.get());
    VisualDiff.Result diff =
        VisualDiff.compare(expected, current, properties.pixelThreshold(), true);
    VisualOutcome outcome;
    if (!baseline.get().browserVersion().equals(browserVersion)) {
      outcome = VisualOutcome.VERSION_MISMATCH;
    } else if (diff.sizeMismatch()) {
      outcome = VisualOutcome.DIFF;
    } else {
      long total = (long) current.getWidth() * current.getHeight();
      outcome =
          VisualDiff.withinRatio(diff.diffPixels(), total, properties.maxDiffRatio())
              ? VisualOutcome.MATCH
              : VisualOutcome.DIFF;
    }
    return new Evaluated(outcome, diff.diffPixels(), diff.sizeMismatch(), diff.diffImage());
  }

  private Admitted admit(UUID attemptId, String leaseToken, Capture capture, boolean readBaseline) {
    LockedAttempt attempt = attempts.requireLeaseHolder(attemptId, leaseToken, "snapshot upload");
    if (!attempts.claimedCaseKeys(attempt).contains(capture.caseKey())) {
      throw new ApiProblemException(
          ProblemType.VALIDATION_FAILED,
          "the snapshot does not fit attempt " + attemptId + "'s claim",
          List.of(new FieldError("caseKey", "not a case of the claimed suite revision")));
    }
    var existing = visual.forCapture(attemptId, capture.caseKey(), capture.snapshotName());
    var context = visual.context(attemptId);
    if (existing.isPresent() || !readBaseline) {
      return new Admitted(attempt, context, existing, Optional.empty());
    }
    if (visual.countForAttempt(attemptId) >= properties.maxSnapshotsPerAttempt()) {
      throw new ApiProblemException(
          ProblemType.ARTIFACT_TOO_LARGE,
          "attempt "
              + attemptId
              + " already has "
              + properties.maxSnapshotsPerAttempt()
              + " snapshots");
    }
    var key =
        new VisualRepository.Key(
            context.projectId(),
            context.suiteKey(),
            capture.caseKey(),
            capture.snapshotName(),
            context.engine(),
            capture.viewport(),
            context.fixtureMode());
    return new Admitted(attempt, context, Optional.empty(), visual.activeBaseline(key, false));
  }

  private static BufferedImage decode(byte[] bytes) throws IOException {
    try {
      return VisualImages.decodePng(new ByteArrayInputStream(bytes));
    } catch (VisualImages.InvalidImageException e) {
      throw new ArtifactRejectedException(ProblemType.UNSUPPORTED_MEDIA_TYPE, e.getMessage());
    }
  }

  private BufferedImage load(VisualRepository.Baseline baseline) throws IOException {
    try (InputStream in = store.open(baseline.storageKey())) {
      return VisualImages.decodePng(in);
    } catch (VisualImages.InvalidImageException e) {
      // The store only holds images this server validated; one that no longer decodes is damage.
      throw new IllegalStateException("baseline " + baseline.id() + " no longer decodes", e);
    }
  }

  private String put(byte[] bytes, List<String> stored) throws IOException {
    ArtifactStore.Stored object =
        store.put(
            new ByteArrayInputStream(bytes),
            new ArtifactStore.Meta(ArtifactKind.SCREENSHOT, Instant.now()));
    stored.add(object.key());
    return object.key();
  }

  private void deleteQuietly(List<String> keys) {
    for (String key : keys) {
      try {
        store.delete(key);
      } catch (IOException | RuntimeException e) {
        // The orphan sweeper removes it later.
        log.warn("could not delete unrecorded snapshot bytes: {}", e.getMessage());
      }
    }
  }

  private static void logCaptured(Admitted admitted, VisualRepository.Comparison c) {
    try (var ctx =
        LogContext.open()
            .put("runId", admitted.context().runId())
            .put("targetId", admitted.context().targetId())
            .put("attemptId", c.attemptId())
            .put("workerId", admitted.attempt().workerId())) {
      log.info(
          "snapshot compared id={} case={} name={} outcome={} diffPixels={}",
          c.id(),
          c.key().caseKey(),
          c.key().snapshotName(),
          c.outcome(),
          c.diffPixels());
    }
  }
}

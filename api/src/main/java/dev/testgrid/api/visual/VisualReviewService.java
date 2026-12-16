package dev.testgrid.api.visual;

import dev.testgrid.api.artifact.ArtifactStore;
import dev.testgrid.api.audit.AuditRepository;
import dev.testgrid.api.auth.ApiPrincipal;
import dev.testgrid.api.common.Redactor;
import dev.testgrid.api.problem.ApiProblemException;
import dev.testgrid.api.problem.FieldError;
import dev.testgrid.api.problem.ProblemType;
import dev.testgrid.api.project.CallerScope;
import java.io.IOException;
import java.io.InputStream;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * PRD-14 FR-2 and FR-4: reading comparisons and baselines, and the audited approval step.
 *
 * <p>An approval locks, in this order: the key (a transaction-scoped advisory lock), the
 * comparison, the active baseline. It is refused ({@code 409 baseline-conflict}) when the key's
 * active baseline is no longer the one the comparison was made against, so a reviewer never
 * replaces a baseline they haven't seen. The new version reuses the comparison's stored image; the
 * old version stays, inactive.
 */
@Service
public class VisualReviewService {

  static final String OBJECT_TYPE = "visual_comparison";
  static final String APPROVE_ACTION = "VISUAL_BASELINE_APPROVED";
  static final String REJECT_ACTION = "VISUAL_COMPARISON_REJECTED";
  static final int MAX_REASON = 500;
  static final int MAX_ITEMS = 200;

  public enum Image {
    BASELINE,
    CURRENT,
    DIFF
  }

  private static final Logger log = LoggerFactory.getLogger(VisualReviewService.class);

  private final VisualRepository visual;
  private final AuditRepository audit;
  private final ArtifactStore store;
  private final CallerScope scope;

  public VisualReviewService(
      VisualRepository visual, AuditRepository audit, ArtifactStore store, CallerScope scope) {
    this.visual = visual;
    this.audit = audit;
    this.store = store;
    this.scope = scope;
  }

  @Transactional(readOnly = true)
  public VisualViews.ComparisonList list(UUID runId, VisualReview review, int limit) {
    return new VisualViews.ComparisonList(
        visual.comparisons(scope.projectId(), runId, review, limit).stream()
            .map(c -> view(c, false))
            .toList());
  }

  @Transactional(readOnly = true)
  public VisualViews.ComparisonView get(UUID id) {
    return view(comparison(id, false), true);
  }

  @Transactional(readOnly = true)
  public VisualViews.BaselineList baselines() {
    return new VisualViews.BaselineList(
        visual.activeBaselines(scope.projectId(), MAX_ITEMS).stream()
            .map(VisualViews.BaselineView::of)
            .toList());
  }

  @Transactional(readOnly = true)
  public VisualViews.BaselineDetail baseline(UUID id) {
    VisualRepository.Baseline baseline = baselineRow(id);
    return new VisualViews.BaselineDetail(
        VisualViews.BaselineView.of(baseline),
        visual.versions(baseline.key()).stream().map(VisualViews.BaselineView::of).toList());
  }

  /** The stored key of one pane's image; {@code 404} when that pane has none. */
  @Transactional(readOnly = true)
  public String imageKey(UUID comparisonId, Image image) {
    VisualRepository.Comparison c = comparison(comparisonId, false);
    String key =
        switch (image) {
          case BASELINE -> c.baselineId() == null ? null : baselineRow(c.baselineId()).storageKey();
          case CURRENT -> c.currentKey();
          case DIFF -> c.diffKey();
        };
    if (key == null) {
      throw new ApiProblemException(
          ProblemType.NOT_FOUND,
          "comparison " + comparisonId + " has no " + image.name().toLowerCase() + " image");
    }
    return key;
  }

  @Transactional(readOnly = true)
  public String baselineImageKey(UUID baselineId) {
    return baselineRow(baselineId).storageKey();
  }

  public InputStream open(String key) throws IOException {
    return store.open(key);
  }

  @Transactional
  public VisualViews.ComparisonView approve(UUID id, VisualReviewRequest request) {
    String reason = reason(request);
    VisualRepository.Comparison c = comparison(id, false);
    visual.lockKey(c.key());
    c = comparison(id, true);
    if (c.review() == VisualReview.APPROVED) {
      return view(c, true);
    }
    requirePending(c, "approved");
    Optional<VisualRepository.Baseline> active = visual.activeBaseline(c.key(), true);
    UUID activeId = active.map(VisualRepository.Baseline::id).orElse(null);
    if (!java.util.Objects.equals(activeId, c.baselineId())) {
      throw new ApiProblemException(
          ProblemType.BASELINE_CONFLICT,
          "comparison "
              + id
              + " was made against "
              + (c.baselineId() == null ? "no baseline" : "baseline " + c.baselineId())
              + ", but the active baseline is now "
              + (activeId == null ? "none" : activeId)
              + "; review the newer comparison instead");
    }
    active.ifPresent(b -> visual.deactivate(b.id()));
    UUID created = visual.insertBaseline(c, ApiPrincipal.actor(), reason);
    visual.review(id, VisualReview.APPROVED, ApiPrincipal.actor(), reason, created);
    VisualRepository.Baseline next = baselineRow(created);
    Map<String, Object> metadata = metadata(c, reason);
    metadata.put("fromBaselineId", activeId);
    metadata.put(
        "fromVersion", active.map(VisualRepository.Baseline::baselineVersion).orElse(null));
    metadata.put("toBaselineId", created);
    metadata.put("toVersion", next.baselineVersion());
    audit.record(ApiPrincipal.actor(), APPROVE_ACTION, OBJECT_TYPE, id, metadata);
    log.info(
        "visual baseline approved key={} version={} comparison={}",
        c.key().lockName(),
        next.baselineVersion(),
        id);
    return view(comparison(id, false), true);
  }

  @Transactional
  public VisualViews.ComparisonView reject(UUID id, VisualReviewRequest request) {
    String reason = reason(request);
    VisualRepository.Comparison c = comparison(id, true);
    if (c.review() == VisualReview.REJECTED) {
      return view(c, true);
    }
    requirePending(c, "rejected");
    visual.review(id, VisualReview.REJECTED, ApiPrincipal.actor(), reason, null);
    audit.record(ApiPrincipal.actor(), REJECT_ACTION, OBJECT_TYPE, id, metadata(c, reason));
    log.info("visual comparison rejected key={} comparison={}", c.key().lockName(), id);
    return view(comparison(id, false), true);
  }

  private static void requirePending(VisualRepository.Comparison c, String verb) {
    if (c.review() == VisualReview.UNREVIEWED) {
      return;
    }
    String why =
        c.review() == VisualReview.NOT_NEEDED
            ? "it matched its baseline and needs no review"
            : "it was already " + c.review().name().toLowerCase();
    throw new ApiProblemException(
        ProblemType.BASELINE_CONFLICT, "comparison " + c.id() + " can't be " + verb + ": " + why);
  }

  private static String reason(VisualReviewRequest request) {
    String reason = Redactor.redact(request.reason().strip());
    if (reason.isEmpty() || reason.length() > MAX_REASON) {
      throw new ApiProblemException(
          ProblemType.VALIDATION_FAILED,
          "Request validation failed",
          List.of(new FieldError("reason", "must be 1 … " + MAX_REASON + " characters")));
    }
    return reason;
  }

  private static Map<String, Object> metadata(VisualRepository.Comparison c, String reason) {
    Map<String, Object> m = new LinkedHashMap<>();
    m.put("suiteKey", c.key().suiteKey());
    m.put("caseKey", c.key().caseKey());
    m.put("snapshotName", c.key().snapshotName());
    m.put("engine", c.key().engine().wireName());
    m.put("viewport", c.key().viewport());
    m.put("fixtureMode", c.key().fixtureMode());
    m.put("runId", c.runId());
    m.put("outcome", c.outcome().name());
    m.put("diffPixels", c.diffPixels());
    m.put("reason", reason);
    return m;
  }

  private VisualRepository.Comparison comparison(UUID id, boolean forUpdate) {
    return visual
        .comparison(scope.projectId(), id, forUpdate)
        .orElseThrow(() ->
            new ApiProblemException(ProblemType.NOT_FOUND, "comparison " + id + " not found"));
  }

  private VisualRepository.Baseline baselineRow(UUID id) {
    return visual
        .baseline(scope.projectId(), id)
        .orElseThrow(
            () -> new ApiProblemException(ProblemType.NOT_FOUND, "baseline " + id + " not found"));
  }

  private VisualViews.ComparisonView view(VisualRepository.Comparison c, boolean withAudit) {
    VisualRepository.Baseline baseline =
        c.baselineId() == null
            ? null
            : visual.baseline(scope.projectId(), c.baselineId()).orElse(null);
    UUID activeId =
        visual.activeBaseline(c.key(), false).map(VisualRepository.Baseline::id).orElse(null);
    long total = (long) c.width() * c.height();
    boolean stale =
        c.review() == VisualReview.UNREVIEWED
            && !java.util.Objects.equals(activeId, c.baselineId());
    return new VisualViews.ComparisonView(
        c.id(),
        c.runId(),
        c.targetId(),
        c.attemptId(),
        VisualViews.KeyView.of(c.key()),
        c.browserVersion(),
        c.outcome(),
        c.review(),
        stale,
        c.width(),
        c.height(),
        c.diffPixels(),
        total,
        c.diffPixels() == null ? null : c.diffPixels() / (double) total,
        c.sizeMismatch(),
        c.pixelThreshold(),
        c.maxDiffRatio(),
        baseline == null ? null : VisualViews.BaselineView.of(baseline),
        activeId,
        new VisualViews.Images(baseline != null, c.currentKey() != null, c.diffKey() != null),
        c.reviewedBy(),
        c.reviewedAt(),
        c.reviewReason(),
        c.approvedBaselineId(),
        c.createdAt(),
        withAudit
            ? audit.forObject(OBJECT_TYPE, c.id(), 100).stream()
                .map(VisualViews.AuditView::of)
                .toList()
            : List.of());
  }
}

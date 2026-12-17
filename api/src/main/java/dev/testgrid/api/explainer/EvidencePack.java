package dev.testgrid.api.explainer;

import com.fasterxml.jackson.annotation.JsonInclude;
import dev.testgrid.api.artifact.ArtifactKind;
import dev.testgrid.api.artifact.ArtifactState;
import dev.testgrid.api.artifact.ArtifactView;
import dev.testgrid.api.common.Hashing;
import dev.testgrid.api.common.Redactor;
import dev.testgrid.api.failure.FailureClassifier.Facts;
import dev.testgrid.api.failure.FailureGroupView;
import dev.testgrid.api.failure.FailureGroupView.Occurrence;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import tools.jackson.databind.json.JsonMapper;

/**
 * Builds the evidence for one failure group (PRD-15 FR-2, FR-3). Pure: the caller reads the group
 * and the log tails, this decides what goes in.
 *
 * <p>What goes in, in priority order, while the serialised JSON stays within {@code maxBytes}:
 *
 * <ol>
 *   <li>{@code G1}: the normalised message and the counted facts. Not the rule's label or its
 *       explanation, so the suggestion is a second opinion rather than an echo of PRD-07.
 *   <li>{@code O1…O5}: occurrences, newest first, one per (case, engine, status), each with its
 *       redacted message cut to {@value #MAX_MESSAGE} characters.
 *   <li>{@code L1…L2}: the log tails of the first two of those attempts that kept a log.
 * </ol>
 *
 * A source that doesn't fit is cut down to the remaining room (if at least {@value #MIN_TEXT}
 * characters of text still fit) or left out. Screenshots and traces are never read or named: only
 * text that was already redacted when it was stored, and redacted again here.
 *
 * <p>Cost: O(k · b) for k candidate sources (≤ 8) and b ≤ 16 KB of JSON, from re-serialising after
 * each addition, which keeps the byte count exact rather than estimated.
 */
public final class EvidencePack {

  public static final String PROMPT_VERSION = "ex_v1";
  static final int MAX_OCCURRENCES = 5;
  static final int MAX_LOGS = 2;
  static final int MAX_MESSAGE = 1000;
  static final int MAX_NORMALISED = 600;
  static final int MIN_TEXT = 120;

  /** What the model sees: nulls left out, so every byte of the budget is evidence. */
  static final JsonMapper WIRE =
      JsonMapper.builder()
          .changeDefaultPropertyInclusion(
              incl -> incl.withValueInclusion(JsonInclude.Include.NON_NULL))
          .build();

  /** The evidence, its exact JSON and that JSON's size and sha256. */
  public record Packed(Evidence evidence, String json, int bytes, String sha256) {}

  private EvidencePack() {}

  public static Packed build(FailureGroupView group, Map<UUID, LogTail> logs, int maxBytes) {
    List<ExplanationSource> candidates = new ArrayList<>();
    candidates.add(groupSource(group));
    List<Occurrence> picked = pick(group.occurrences());
    for (int i = 0; i < picked.size(); i++) {
      candidates.add(occurrenceSource("O" + (i + 1), picked.get(i)));
    }
    int logNo = 0;
    Set<UUID> seen = new HashSet<>();
    for (Occurrence o : picked) {
      if (logNo == MAX_LOGS) {
        break;
      }
      Optional<ArtifactView> log = logOf(o);
      if (log.isEmpty() || !seen.add(log.get().id())) {
        continue;
      }
      LogTail tail = logs.get(log.get().id());
      if (tail == null || tail.isEmpty()) {
        continue;
      }
      logNo++;
      candidates.add(logSource("L" + logNo, o, tail));
    }

    List<ExplanationSource> kept = new ArrayList<>();
    for (ExplanationSource source : candidates) {
      kept.add(source);
      if (size(group.id(), kept) <= maxBytes) {
        continue;
      }
      kept.removeLast();
      ExplanationSource shortened = shorten(group.id(), kept, source, maxBytes);
      if (shortened != null) {
        kept.add(shortened);
      }
    }
    Evidence evidence = new Evidence(PROMPT_VERSION, group.id(), kept);
    String json = WIRE.writeValueAsString(evidence);
    byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
    if (bytes.length > maxBytes) {
      // Only possible if G1 alone is over the budget, which MAX_NORMALISED rules out above 1 KB.
      throw new IllegalStateException("evidence over budget: " + bytes.length + " > " + maxBytes);
    }
    return new Packed(evidence, json, bytes.length, Hashing.sha256Hex(bytes));
  }

  /** The log artifacts {@link #build} may cite, so the caller reads only those (at most five). */
  public static List<UUID> logArtifactIds(FailureGroupView group) {
    return pick(group.occurrences()).stream()
        .map(EvidencePack::logOf)
        .flatMap(Optional::stream)
        .map(ArtifactView::id)
        .distinct()
        .toList();
  }

  /** Binary search on the text length: the longest prefix that still fits, or null. */
  private static ExplanationSource shorten(
      UUID groupId, List<ExplanationSource> kept, ExplanationSource source, int maxBytes) {
    String text = source.text();
    int lo = MIN_TEXT;
    int hi = text.length() - 1;
    ExplanationSource best = null;
    while (lo <= hi) {
      int mid = (lo + hi) >>> 1;
      ExplanationSource candidate = source.withText(text.substring(0, mid) + "…");
      kept.add(candidate);
      boolean fits = size(groupId, kept) <= maxBytes;
      kept.removeLast();
      if (fits) {
        best = candidate;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return best;
  }

  private static int size(UUID groupId, List<ExplanationSource> sources) {
    return WIRE.writeValueAsString(new Evidence(PROMPT_VERSION, groupId, sources))
        .getBytes(StandardCharsets.UTF_8)
        .length;
  }

  private static List<Occurrence> pick(List<Occurrence> newestFirst) {
    List<Occurrence> out = new ArrayList<>();
    Set<String> keys = new HashSet<>();
    for (Occurrence o : newestFirst) {
      if (keys.add(o.caseKey() + "|" + o.engine() + "|" + o.status())) {
        out.add(o);
      }
      if (out.size() == MAX_OCCURRENCES) {
        break;
      }
    }
    return out;
  }

  private static Optional<ArtifactView> logOf(Occurrence o) {
    return o.artifacts().stream()
        .filter(a -> a.kind() == ArtifactKind.LOG && a.state() == ArtifactState.AVAILABLE)
        .findFirst();
  }

  private static ExplanationSource groupSource(FailureGroupView group) {
    Facts f = group.evidence().facts();
    ExplanationFacts facts =
        new ExplanationFacts(
            group.errorClass().name(),
            f.occurrences(),
            f.attempts(),
            f.runs(),
            f.engines(),
            f.passedOnRetry(),
            f.statusesSeen().stream().sorted().toList(),
            List.copyOf(f.casesLabelledFlaky()));
    return new ExplanationSource(
        "G1",
        ExplanationSourceKind.GROUP,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        null,
        cut(Redactor.redact(group.normalisedMessage()), MAX_NORMALISED),
        facts);
  }

  private static ExplanationSource occurrenceSource(String id, Occurrence o) {
    String message = o.errorMessage() == null ? "(no message)" : Redactor.redact(o.errorMessage());
    return new ExplanationSource(
        id,
        ExplanationSourceKind.OCCURRENCE,
        o.runId(),
        o.attemptId(),
        null,
        o.engine(),
        o.suiteKey(),
        o.caseKey(),
        o.status(),
        o.attemptNo(),
        null,
        null,
        cut(message, MAX_MESSAGE),
        null);
  }

  private static ExplanationSource logSource(String id, Occurrence o, LogTail tail) {
    return new ExplanationSource(
        id,
        ExplanationSourceKind.LOG,
        o.runId(),
        o.attemptId(),
        tail.artifactId(),
        o.engine(),
        null,
        null,
        null,
        null,
        tail.firstLine(),
        tail.lastLine(),
        tail.text(),
        null);
  }

  private static String cut(String text, int max) {
    if (text == null || text.isEmpty()) {
      return "(empty)";
    }
    return text.length() <= max ? text : text.substring(0, max - 1) + "…";
  }
}

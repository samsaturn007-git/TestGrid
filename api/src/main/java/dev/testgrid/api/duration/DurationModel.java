package dev.testgrid.api.duration;

import dev.testgrid.api.domain.PredictionSource;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;

/**
 * PRD-11 FR-1: a target's predicted duration, the sum of its cases' predictions. Each case takes
 * the first that exists of: its own p50 ({@code HISTORY}), the manifest's {@code
 * expectedDurationMs} ({@code MANIFEST}), the median p50 of the suite revision's cases on that
 * engine ({@code SUITE_MEDIAN}), the configured default ({@code DEFAULT}). The target is labelled
 * with the weakest source any case needed, so a single guessed case is never hidden behind history.
 * Pure: the same inputs always give the same answer (SCHED-002).
 */
public final class DurationModel {

  private DurationModel() {}

  /** One case of the target: its key and the manifest's expectation, if any. */
  public record CaseInput(String caseKey, Integer expectedDurationMs) {}

  public record Prediction(long predictedMs, PredictionSource source) {}

  /** The lower median of the values (the middle one, or the lower of the two middle ones). */
  public static Long median(Collection<Long> values) {
    if (values.isEmpty()) {
      return null;
    }
    List<Long> sorted = new ArrayList<>(values);
    sorted.sort(null);
    return sorted.get((sorted.size() - 1) / 2);
  }

  /** One case's predicted duration and where it came from. */
  public record CasePrediction(String caseKey, long predictedMs, PredictionSource source) {}

  /**
   * Each case's prediction, in the order given (PRD-11 FR-3: DURATION_BALANCED packs by these).
   *
   * @param p50ByCase the suite revision's p50 per case on the target's engine (may hold other
   *     cases)
   * @param defaultCaseMs the last fallback
   */
  public static List<CasePrediction> perCase(
      List<CaseInput> cases, Map<String, Long> p50ByCase, long defaultCaseMs) {
    Long suiteMedian = median(p50ByCase.values());
    List<CasePrediction> out = new ArrayList<>(cases.size());
    for (CaseInput c : cases) {
      Long own = p50ByCase.get(c.caseKey());
      if (own != null) {
        out.add(new CasePrediction(c.caseKey(), own, PredictionSource.HISTORY));
      } else if (c.expectedDurationMs() != null) {
        out.add(new CasePrediction(c.caseKey(), c.expectedDurationMs(), PredictionSource.MANIFEST));
      } else if (suiteMedian != null) {
        out.add(new CasePrediction(c.caseKey(), suiteMedian, PredictionSource.SUITE_MEDIAN));
      } else {
        out.add(new CasePrediction(c.caseKey(), defaultCaseMs, PredictionSource.DEFAULT));
      }
    }
    return out;
  }

  /**
   * @param cases the target's cases
   * @param p50ByCase the suite revision's p50 per case on the target's engine (may hold other
   *     cases)
   * @param defaultCaseMs the last fallback
   */
  public static Prediction predict(
      List<CaseInput> cases, Map<String, Long> p50ByCase, long defaultCaseMs) {
    return total(perCase(cases, p50ByCase, defaultCaseMs));
  }

  /** The sum of the cases' predictions, labelled with the weakest source any of them needed. */
  public static Prediction total(List<CasePrediction> cases) {
    long total = 0;
    PredictionSource weakest = PredictionSource.HISTORY;
    for (CasePrediction c : cases) {
      total += c.predictedMs();
      if (c.source().ordinal() > weakest.ordinal()) {
        weakest = c.source();
      }
    }
    // A target with no cases is predicted at zero, from nothing better than the default.
    return new Prediction(total, cases.isEmpty() ? PredictionSource.DEFAULT : weakest);
  }
}

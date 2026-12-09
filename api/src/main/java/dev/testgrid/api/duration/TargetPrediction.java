package dev.testgrid.api.duration;

import dev.testgrid.api.domain.Engine;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * PRD-11 FR-1: the predictions for a new target. A target runs every case of its suite revision,
 * or, when sharded or a FAILED_CASES rerun, the cases assigned to it (FR-3, FR-4).
 */
@Component
public class TargetPrediction {

  private final DurationStatsRepository stats;
  private final DurationProperties properties;

  public TargetPrediction(DurationStatsRepository stats, DurationProperties properties) {
    this.stats = stats;
    this.properties = properties;
  }

  /** What predicting needs, read once per engine: the cases and their history. */
  public record SuiteDurations(
      List<DurationModel.CaseInput> cases, Map<String, Long> p50ByCase, long defaultCaseMs) {

    /** Every case's prediction, in manifest order. */
    public List<DurationModel.CasePrediction> perCase() {
      return DurationModel.perCase(cases, p50ByCase, defaultCaseMs);
    }

    public DurationModel.Prediction forAll() {
      return DurationModel.predict(cases, p50ByCase, defaultCaseMs);
    }

    public DurationModel.Prediction forCases(Collection<String> caseKeys) {
      Set<String> wanted = new HashSet<>(caseKeys);
      return DurationModel.total(
          perCase().stream().filter(c -> wanted.contains(c.caseKey())).toList());
    }
  }

  public SuiteDurations inputs(UUID suiteId, String suiteRevision, Engine engine) {
    return new SuiteDurations(
        stats.cases(suiteId), stats.p50s(suiteRevision, engine), properties.defaultCaseMs());
  }

  public DurationModel.Prediction forTarget(UUID suiteId, String suiteRevision, Engine engine) {
    return inputs(suiteId, suiteRevision, engine).forAll();
  }
}

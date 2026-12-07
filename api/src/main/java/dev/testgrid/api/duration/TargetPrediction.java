package dev.testgrid.api.duration;

import dev.testgrid.api.domain.Engine;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * PRD-11 FR-1: the prediction stored on a new target. Until sharding (T4) assigns cases, a target
 * runs every case of its suite revision.
 */
@Component
public class TargetPrediction {

  private final DurationStatsRepository stats;
  private final DurationProperties properties;

  public TargetPrediction(DurationStatsRepository stats, DurationProperties properties) {
    this.stats = stats;
    this.properties = properties;
  }

  public DurationModel.Prediction forTarget(UUID suiteId, String suiteRevision, Engine engine) {
    return DurationModel.predict(
        stats.cases(suiteId), stats.p50s(suiteRevision, engine), properties.defaultCaseMs());
  }
}

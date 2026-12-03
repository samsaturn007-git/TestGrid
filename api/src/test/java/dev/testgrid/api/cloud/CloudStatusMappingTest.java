package dev.testgrid.api.cloud;

import static org.assertj.core.api.Assertions.assertThat;

import dev.testgrid.api.domain.AttemptStatus;
import dev.testgrid.api.domain.TargetStatus;
import org.junit.jupiter.api.Test;

/** PRD-09 FR-6: the status mapping table in contracts §2.5, row by row. */
class CloudStatusMappingTest {

  @Test
  void anActiveAttemptIsRunning() {
    assertThat(CloudStatusMapping.targetStatus(AttemptStatus.CLAIMED, false))
        .isEqualTo(TargetStatus.RUNNING);
    assertThat(CloudStatusMapping.targetStatus(AttemptStatus.RUNNING, true))
        .isEqualTo(TargetStatus.RUNNING);
  }

  @Test
  void resultsDecide() {
    assertThat(CloudStatusMapping.targetStatus(AttemptStatus.PASSED, true))
        .isEqualTo(TargetStatus.PASSED);
    assertThat(CloudStatusMapping.targetStatus(AttemptStatus.FAILED, true))
        .isEqualTo(TargetStatus.FAILED);
    assertThat(CloudStatusMapping.targetStatus(AttemptStatus.TIMED_OUT, true))
        .isEqualTo(TargetStatus.TIMED_OUT);
    // All cases SKIPPED: the attempt ended INFRA_ERROR (contracts §2.2).
    assertThat(CloudStatusMapping.targetStatus(AttemptStatus.INFRA_ERROR, true))
        .isEqualTo(TargetStatus.INFRA_ERROR);
  }

  @Test
  void withoutResultsNothingIsEverPassed() {
    for (AttemptStatus attempt : AttemptStatus.values()) {
      if (attempt.isActive()) {
        continue;
      }
      TargetStatus status = CloudStatusMapping.targetStatus(attempt, false);
      assertThat(status).as(attempt.name()).isNotIn(TargetStatus.PASSED, TargetStatus.FAILED);
      TargetStatus expected =
          switch (attempt) {
            case CANCELLED -> TargetStatus.CANCELLED;
            case TIMED_OUT -> TargetStatus.TIMED_OUT;
            default -> TargetStatus.INFRA_ERROR;
          };
      assertThat(status).as(attempt.name()).isEqualTo(expected);
    }
  }
}

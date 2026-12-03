package dev.testgrid.api.cloud;

import dev.testgrid.api.domain.AttemptStatus;
import dev.testgrid.api.domain.TargetStatus;

/**
 * PRD-09 FR-6: what a BrowserStack session means for TestGrid's {@code TargetStatus} (contracts
 * §2.5). BrowserStack reports how the remote browser ended ({@code running}, {@code done}, {@code
 * error}, {@code timeout}, or {@code passed} / {@code failed} once marked); it cannot see the
 * assertions, which run in the worker. So:
 *
 * <ul>
 *   <li>while the attempt is active, the session is {@code RUNNING};
 *   <li>with validated case results, the results decide (contracts §2.2), whatever the remote says;
 *   <li>without results, a cancelled or timed-out attempt keeps that status, and every other ending
 *       is {@code INFRA_ERROR}: a remote {@code passed} or {@code done} without results is never
 *       {@code PASSED}.
 * </ul>
 */
public final class CloudStatusMapping {

  private CloudStatusMapping() {}

  /**
   * BrowserStack's own status is deliberately not a parameter: it is shown next to this answer,
   * never used to reach it.
   *
   * @param attempt the attempt the session ran in
   * @param hasResults whether that attempt stored case results
   */
  public static TargetStatus targetStatus(AttemptStatus attempt, boolean hasResults) {
    if (attempt.isActive()) {
      return TargetStatus.RUNNING;
    }
    if (hasResults) {
      return switch (attempt) {
        case PASSED -> TargetStatus.PASSED;
        case FAILED -> TargetStatus.FAILED;
        case TIMED_OUT -> TargetStatus.TIMED_OUT;
        // Results that are all SKIPPED end INFRA_ERROR (contracts §2.2), as does anything else.
        default -> TargetStatus.INFRA_ERROR;
      };
    }
    return switch (attempt) {
      case CANCELLED -> TargetStatus.CANCELLED;
      case TIMED_OUT -> TargetStatus.TIMED_OUT;
      default -> TargetStatus.INFRA_ERROR;
    };
  }
}

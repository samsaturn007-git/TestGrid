package dev.testgrid.api.dispatch;

import dev.testgrid.api.domain.SchedulerPolicy;
import java.time.Instant;

/**
 * {@code GET} / {@code PUT /api/v1/scheduler} (PRD-11 FR-2): the one {@code scheduler_settings}
 * row. {@code agingWeight} is milliseconds of priority per millisecond waited; LPT_AGING needs it
 * above 0. {@code version} counts the changes made through {@code PUT}.
 */
public record SchedulerView(
    SchedulerPolicy policy,
    double agingWeight,
    int globalMaxSessions,
    int maxAttempts,
    int leaseTtlSeconds,
    int version,
    Instant updatedAt) {

  static SchedulerView of(SchedulerSettingsRepository.Stored stored) {
    SchedulerSettings s = stored.settings();
    return new SchedulerView(
        s.policy(),
        s.agingWeight(),
        s.globalMaxSessions(),
        s.maxAttempts(),
        s.leaseTtlSeconds(),
        stored.version(),
        stored.updatedAt());
  }
}

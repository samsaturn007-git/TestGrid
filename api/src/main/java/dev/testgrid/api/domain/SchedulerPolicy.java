package dev.testgrid.api.domain;

/**
 * Contracts §3 {@code scheduler_settings.policy}: {@code FIFO} by {@code (queued_at, id)}, or
 * {@code LPT_AGING}, longest predicted first with aging (PRD-11 FR-2).
 */
public enum SchedulerPolicy {
  FIFO,
  LPT_AGING
}

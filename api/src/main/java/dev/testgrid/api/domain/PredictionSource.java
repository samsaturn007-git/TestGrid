package dev.testgrid.api.domain;

/**
 * Contracts §2.1 {@code PredictionSource} (PRD-11 FR-1, CONFLICT_REGISTER N57): where a target's
 * predicted duration came from, strongest first. A target is labelled with the weakest source any
 * of its cases needed.
 */
public enum PredictionSource {
  /** The case's own p50 from {@code duration_stats}. */
  HISTORY,
  /** The manifest's {@code expectedDurationMs}. */
  MANIFEST,
  /** The median p50 of the suite revision's other cases on that engine. */
  SUITE_MEDIAN,
  /** The configured global default per case. */
  DEFAULT
}

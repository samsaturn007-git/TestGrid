package dev.testgrid.api.visual;

/** Contracts §2.1 {@code VisualOutcome} (PRD-14): what one comparison found. */
public enum VisualOutcome {
  /** Within the thresholds of the active baseline. */
  MATCH,
  /** More pixels differ than {@code maxDiffRatio} allows, or the sizes differ. */
  DIFF,
  /** No baseline exists for the key yet: the capture waits for a first approval. */
  NO_BASELINE,
  /** The baseline was captured by another browser version, so pixels are not evidence. */
  VERSION_MISMATCH
}

package dev.testgrid.api.explainer;

/**
 * Contracts §2.1 {@code ExplanationOutcome} (PRD-15 FR-3). {@code ACCEPTED}: the response passed
 * the schema and every citation is a source that was sent. {@code DISCARDED}: a response came back
 * but failed validation; its text is not kept. {@code FAILED}: no usable response (timeout,
 * provider error, refusal, truncation).
 */
public enum ExplanationOutcome {
  ACCEPTED,
  DISCARDED,
  FAILED
}

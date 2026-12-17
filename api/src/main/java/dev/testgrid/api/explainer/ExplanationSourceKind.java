package dev.testgrid.api.explainer;

/**
 * Contracts §2.1 {@code ExplanationSourceKind}: what one cited piece of evidence is. {@code GROUP}:
 * the group's normalised message and counted facts. {@code OCCURRENCE}: one case result or
 * attempt-level failure with its redacted message. {@code LOG}: the tail of an attempt's log.
 */
public enum ExplanationSourceKind {
  GROUP,
  OCCURRENCE,
  LOG
}

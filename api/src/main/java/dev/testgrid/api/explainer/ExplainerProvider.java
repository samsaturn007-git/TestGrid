package dev.testgrid.api.explainer;

/**
 * Contracts §2.1 {@code ExplainerProvider} (PRD-15 FR-4): which {@link Explainer} wrote an
 * explanation. {@code MOCK} is offline and deterministic; {@code ANTHROPIC} calls Claude.
 */
public enum ExplainerProvider {
  MOCK,
  ANTHROPIC
}

package dev.testgrid.api.explainer;

import dev.testgrid.api.common.ApiNullable;

/**
 * Which explainer this deployment can use, decided once at startup (PRD-15 FR-4, AC-1). With {@code
 * provider=anthropic} and no key the feature is unavailable and the rest of the API is unaffected:
 * a missing key never stops startup.
 */
public record ExplainerAvailability(@ApiNullable Explainer explainer, @ApiNullable String reason) {

  static ExplainerAvailability of(Explainer explainer) {
    return new ExplainerAvailability(explainer, null);
  }

  static ExplainerAvailability none(String reason) {
    return new ExplainerAvailability(null, reason);
  }

  public boolean available() {
    return explainer != null;
  }
}

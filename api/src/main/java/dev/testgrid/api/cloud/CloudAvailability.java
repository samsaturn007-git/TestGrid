package dev.testgrid.api.cloud;

import org.springframework.stereotype.Component;

/**
 * Whether this deployment can run a BROWSERSTACK target, and if not, a sentence saying why (PRD-09
 * AC-1, FR-8, CONFLICT_REGISTER N41). The reason names settings, never their values.
 */
@Component
public class CloudAvailability {

  /** The answer for one provider. {@code reason} is null exactly when it is available. */
  public record Availability(boolean available, String reason) {}

  /**
   * The cloud launch itself (SDK, external sessions, budget guard) arrives in PRD-09 T4; until then
   * a fully configured deployment still refuses, and says so.
   */
  static final boolean LAUNCH_IMPLEMENTED = false;

  private final BrowserStackProperties properties;

  public CloudAvailability(BrowserStackProperties properties) {
    this.properties = properties;
  }

  public Availability browserstack() {
    if (!properties.enabled()) {
      return new Availability(
          false, "BrowserStack is not enabled on this deployment (TESTGRID_BROWSERSTACK_ENABLED).");
    }
    if (!properties.hasCredentials()) {
      return new Availability(
          false, "BROWSERSTACK_USERNAME and BROWSERSTACK_ACCESS_KEY are not both set on the API.");
    }
    if (!LAUNCH_IMPLEMENTED) {
      return new Availability(
          false, "Launching on BrowserStack is not implemented yet (PRD-09 T4).");
    }
    return new Availability(true, null);
  }
}

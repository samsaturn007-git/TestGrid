package dev.testgrid.api.cloud;

import org.springframework.stereotype.Component;

/**
 * Whether this deployment can run a BROWSERSTACK target, and if not, a sentence saying why (PRD-09
 * AC-1, FR-8, CONFLICT_REGISTER N41). The reason names settings, never their values. Available does
 * not mean a cloud worker is running: like a local engine nobody serves, an unclaimed cloud target
 * ends INFRA_ERROR (WORKER_LOST) after the dispatch timeout.
 */
@Component
public class CloudAvailability {

  /** The answer for one provider. {@code reason} is null exactly when it is available. */
  public record Availability(boolean available, String reason) {}

  private final BrowserStackProperties properties;

  public CloudAvailability(BrowserStackProperties properties) {
    this.properties = properties;
  }

  public BrowserStackProperties settings() {
    return properties;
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
    return new Availability(true, null);
  }
}

package dev.testgrid.api.cloud;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * PRD-09 FR-9 (CONFLICT_REGISTER N42): BrowserStack is opt-in. The credentials come only from the
 * environment ({@code BROWSERSTACK_USERNAME}, {@code BROWSERSTACK_ACCESS_KEY}); they are never
 * stored, logged or returned, and {@link #toString()} says only whether each is set.
 */
@ConfigurationProperties("testgrid.browserstack")
public record BrowserStackProperties(
    @DefaultValue("false") boolean enabled,
    @DefaultValue("") String username,
    @DefaultValue("") String accessKey) {

  public boolean hasCredentials() {
    return !username.isBlank() && !accessKey.isBlank();
  }

  @Override
  public String toString() {
    return "BrowserStackProperties[enabled="
        + enabled
        + ", username="
        + (username.isBlank() ? "<unset>" : "<set>")
        + ", accessKey="
        + (accessKey.isBlank() ? "<unset>" : "<set>")
        + "]";
  }
}

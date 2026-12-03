package dev.testgrid.api.cloud;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.ConstructorBinding;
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
    @DefaultValue("") String accessKey,
    @DefaultValue("2") int maxSessionsPerRun,
    @DefaultValue("4") int maxSessionsPerDay) {

  // Two constructors: the binder must be told which one binds.
  @ConstructorBinding
  public BrowserStackProperties {
    if (maxSessionsPerRun < 1 || maxSessionsPerRun > 3) {
      throw new IllegalArgumentException("BROWSERSTACK_MAX_SESSIONS_PER_RUN must be 1..3");
    }
    if (maxSessionsPerDay < 0 || maxSessionsPerDay > 500) {
      throw new IllegalArgumentException("BROWSERSTACK_MAX_SESSIONS_PER_DAY must be 0..500");
    }
  }

  /** Before PRD-09 T4 the record had three components; tests build it that way. */
  public BrowserStackProperties(boolean enabled, String username, String accessKey) {
    this(enabled, username, accessKey, 2, 4);
  }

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
        + ", maxSessionsPerRun="
        + maxSessionsPerRun
        + ", maxSessionsPerDay="
        + maxSessionsPerDay
        + "]";
  }
}

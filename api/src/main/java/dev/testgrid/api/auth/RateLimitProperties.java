package dev.testgrid.api.auth;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * PRD-12 FR-2 ({@code testgrid.rate-limit}): requests per token per minute on run creation (create
 * and rerun) and on quarantine changes. 0 turns that limit off (the load baseline measures the API
 * without it, and says so).
 */
@ConfigurationProperties("testgrid.rate-limit")
public record RateLimitProperties(
    @DefaultValue("60") int runsPerMinute, @DefaultValue("10") int quarantinesPerMinute) {

  public RateLimitProperties {
    if (runsPerMinute < 0 || runsPerMinute > 100_000) {
      throw new IllegalArgumentException("testgrid.rate-limit.runs-per-minute must be 0..100000");
    }
    if (quarantinesPerMinute < 0 || quarantinesPerMinute > 10_000) {
      throw new IllegalArgumentException(
          "testgrid.rate-limit.quarantines-per-minute must be 0..10000");
    }
  }
}

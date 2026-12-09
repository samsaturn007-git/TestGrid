package dev.testgrid.api.duration;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * PRD-11 FR-1: {@code window} is k, the number of recent PASSED durations a case's p50 and p90 are
 * taken from; {@code defaultCaseMs} is the last fallback for a case with nothing else to go on.
 */
@ConfigurationProperties("testgrid.duration")
public record DurationProperties(
    @DefaultValue("10") int window, @DefaultValue("10000") int defaultCaseMs) {

  public DurationProperties {
    if (window < 1 || window > 100) {
      throw new IllegalArgumentException("testgrid.duration.window must be 1..100");
    }
    if (defaultCaseMs < 1 || defaultCaseMs > 3_600_000) {
      throw new IllegalArgumentException("testgrid.duration.default-case-ms must be 1..3600000");
    }
  }
}

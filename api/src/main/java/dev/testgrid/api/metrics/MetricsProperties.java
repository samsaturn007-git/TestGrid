package dev.testgrid.api.metrics;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** PRD-12 FR-5: how often {@link TestgridMetrics} reads the database (default 5 s). */
@ConfigurationProperties("testgrid.metrics")
public record MetricsProperties(Duration pollInterval) {
  public MetricsProperties {
    if (pollInterval == null) {
      pollInterval = Duration.ofSeconds(5);
    }
    if (pollInterval.toMillis() < 500 || pollInterval.toMinutes() > 5) {
      throw new IllegalArgumentException("testgrid.metrics.poll-interval must be 0.5 s … 5 min");
    }
  }
}

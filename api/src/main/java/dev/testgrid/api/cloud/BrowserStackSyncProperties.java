package dev.testgrid.api.cloud;

import java.util.regex.Pattern;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * PRD-09 FR-5: the metadata sync. Every {@code intervalMs} it reads up to {@code batchSize}
 * recorded sessions of finished attempts from BrowserStack. {@code apiUrl} is operator
 * configuration, never client input (ADR-003): BrowserStack's own host, or a loopback mock in
 * tests.
 */
@ConfigurationProperties("testgrid.browserstack.sync")
public record BrowserStackSyncProperties(
    @DefaultValue("true") boolean loopEnabled,
    @DefaultValue("15000") long intervalMs,
    @DefaultValue("20") int batchSize,
    @DefaultValue(BrowserStackClient.DEFAULT_BASE_URL) String apiUrl) {

  private static final Pattern LOOPBACK = Pattern.compile("^http://127\\.0\\.0\\.1:[0-9]{1,5}$");

  public BrowserStackSyncProperties {
    if (intervalMs < 1000 || intervalMs > 600_000) {
      throw new IllegalArgumentException(
          "testgrid.browserstack.sync.interval-ms must be 1000..600000");
    }
    if (batchSize < 1 || batchSize > 100) {
      throw new IllegalArgumentException("testgrid.browserstack.sync.batch-size must be 1..100");
    }
    if (!BrowserStackClient.DEFAULT_BASE_URL.equals(apiUrl)
        && !LOOPBACK.matcher(apiUrl).matches()) {
      throw new IllegalArgumentException(
          "testgrid.browserstack.sync.api-url must be "
              + BrowserStackClient.DEFAULT_BASE_URL
              + " or a http://127.0.0.1:<port> mock");
    }
  }
}

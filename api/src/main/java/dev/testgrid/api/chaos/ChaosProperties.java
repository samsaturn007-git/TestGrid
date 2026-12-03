package dev.testgrid.api.chaos;

import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * PRD-10 FR-1 (CONFLICT_REGISTER N46): {@code TESTGRID_CHAOS}, empty (off, the default) or exactly
 * {@code enabled}. Any other value is a typo and stops startup rather than guessing.
 */
@ConfigurationProperties("testgrid.chaos")
public record ChaosProperties(@DefaultValue("") String mode) {

  public static final String ENABLED = "enabled";

  public ChaosProperties {
    mode = mode == null ? "" : mode.trim();
    if (!mode.isEmpty() && !ENABLED.equals(mode)) {
      throw new IllegalArgumentException(
          "TESTGRID_CHAOS must be empty or 'enabled' (got '" + mode + "')");
    }
  }

  public boolean enabled() {
    return ENABLED.equals(mode);
  }
}

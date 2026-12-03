package dev.testgrid.api.chaos;

import dev.testgrid.api.config.TestgridProperties;
import dev.testgrid.api.problem.ApiProblemException;
import dev.testgrid.api.problem.ProblemType;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * PRD-10 FR-1, AC-5 (CHAOS-004, CONFLICT_REGISTER N46): the one switch for every fault hook. Chaos
 * is on only with {@code TESTGRID_PROFILE=local} <em>and</em> {@code TESTGRID_CHAOS=enabled};
 * asking for it under any other profile stops the API at startup, so a stray variable can never arm
 * a shared deployment.
 */
@Component
public class ChaosGate {

  private static final Logger log = LoggerFactory.getLogger(ChaosGate.class);

  private final boolean enabled;

  public ChaosGate(ChaosProperties chaos, TestgridProperties testgrid) {
    if (chaos.enabled() && !testgrid.isLocal()) {
      throw new IllegalStateException(
          "TESTGRID_CHAOS=enabled is refused unless TESTGRID_PROFILE=local (CHAOS-004)");
    }
    this.enabled = chaos.enabled();
    if (enabled) {
      log.warn(
          "chaos hooks are enabled (local profile): fault points and chaos endpoints are live");
    }
  }

  public boolean enabled() {
    return enabled;
  }

  /** The chaos endpoints answer {@code 404} when chaos is off, as if they did not exist. */
  public void requireEnabled() {
    if (!enabled) {
      throw new ApiProblemException(ProblemType.NOT_FOUND, "not found");
    }
  }
}

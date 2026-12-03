package dev.testgrid.api.chaos;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.testgrid.api.config.TestgridProperties;
import dev.testgrid.api.problem.ApiProblemException;
import org.junit.jupiter.api.Test;

/** PRD-10 FR-1 (N46): the chaos gate, every combination of profile and setting. */
class ChaosGateTest {

  private static ChaosGate gate(String mode, String profile) {
    return new ChaosGate(new ChaosProperties(mode), new TestgridProperties(profile));
  }

  @Test
  void onOnlyWithTheLocalProfileAndTheExactValue() {
    assertThat(gate("enabled", "local").enabled()).isTrue();
    assertThat(gate("", "local").enabled()).isFalse();
    assertThat(gate(null, "local").enabled()).isFalse();
    assertThat(gate("", null).enabled()).isFalse();
  }

  @Test
  void chaos004EnabledOutsideTheLocalProfileIsRefused() {
    for (String profile : new String[] {null, "", "prod", "LOCAL", "local "}) {
      assertThatThrownBy(() -> gate("enabled", profile))
          .as(String.valueOf(profile))
          .isInstanceOf(IllegalStateException.class)
          .hasMessageContaining("refused unless TESTGRID_PROFILE=local");
    }
  }

  @Test
  void anyOtherValueIsATypoAndRefused() {
    for (String value : new String[] {"on", "true", "Enabled", "1"}) {
      assertThatThrownBy(() -> new ChaosProperties(value))
          .as(value)
          .isInstanceOf(IllegalArgumentException.class)
          .hasMessageContaining("must be empty or 'enabled'");
    }
  }

  @Test
  void theEndpointsAre404WhenOff() {
    assertThatThrownBy(() -> gate("", "local").requireEnabled())
        .isInstanceOf(ApiProblemException.class);
  }
}

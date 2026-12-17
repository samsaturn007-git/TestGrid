package dev.testgrid.api.explainer;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.Duration;
import org.junit.jupiter.api.Test;

/** PRD-15 AC-1 and FR-4: without a key nothing breaks, the feature is just unavailable. */
class ExplainerConfigTest {

  static ExplainerProperties props(String provider, String key) {
    return new ExplainerProperties(
        provider,
        key,
        "https://api.anthropic.com",
        "claude-opus-5-5",
        true,
        2048,
        Duration.ofSeconds(30),
        8192,
        20,
        new BigDecimal("1.00"),
        new BigDecimal("5.00"),
        new BigDecimal("25.00"));
  }

  @Test
  void ac1TheAnthropicProviderWithoutAKeyIsUnavailableNotAStartupFailure() {
    ExplainerAvailability a = new ExplainerConfig().explainerAvailability(props("anthropic", ""));
    assertThat(a.available()).isFalse();
    assertThat(a.reason()).contains("ANTHROPIC_API_KEY is not set");
  }

  @Test
  void theDefaultIsTheOfflineMockAndOffMeansOff() {
    assertThat(new ExplainerConfig().explainerAvailability(props("mock", "")).explainer())
        .isInstanceOf(MockExplainer.class);
    assertThat(new ExplainerConfig().explainerAvailability(props("off", "k")).available())
        .isFalse();
  }

  @Test
  void theKeyNeverShowsInToStringAndBadSettingsFailFast() {
    assertThat(props("anthropic", "sk-ant-test-only-value").toString())
        .doesNotContain("sk-ant-test-only-value")
        .contains("apiKey=set");
    assertThatThrownBy(() -> props("openai", "")).hasMessageContaining("provider");
  }

  @Test
  void costIsMicroDollarsAtTheCeilingPricesRoundedUp() {
    ExplainerProperties p = props("anthropic", "k");
    assertThat(p.costMicroUsd(2400, 180)).isEqualTo(16_500);
    assertThat(p.costMicroUsd(0, 0)).isZero();
    assertThat(p.dailyCostCapMicroUsd()).isEqualTo(1_000_000);
  }
}

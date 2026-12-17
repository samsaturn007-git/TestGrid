package dev.testgrid.api.explainer;

import java.math.BigDecimal;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;

/**
 * PRD-15 FR-2 and FR-4 (ADR-009). {@code provider} is {@code mock} (offline, the default), {@code
 * anthropic} (needs {@code apiKey}, read only from {@code ANTHROPIC_API_KEY}) or {@code off}. A
 * project must also opt in (FR-1), so a fresh install sends nothing anywhere.
 *
 * <p>Costs are estimated at {@code inputUsdPerMtok} / {@code outputUsdPerMtok}. The defaults ($5
 * and $25 per million tokens) are above Claude Opus 5.5's list price ($4 / $20), so a refusal
 * routed to a fallback model is not under-counted.
 */
@ConfigurationProperties("testgrid.explainer")
public record ExplainerProperties(
    @DefaultValue("mock") String provider,
    @DefaultValue("") String apiKey,
    @DefaultValue("https://api.anthropic.com") String baseUrl,
    @DefaultValue("claude-opus-5-5") String model,
    @DefaultValue("true") boolean fallbacks,
    @DefaultValue("2048") int maxOutputTokens,
    @DefaultValue("30s") Duration timeout,
    @DefaultValue("8192") int maxEvidenceBytes,
    @DefaultValue("20") int dailyRequestCap,
    @DefaultValue("1.00") BigDecimal dailyCostCapUsd,
    @DefaultValue("5.00") BigDecimal inputUsdPerMtok,
    @DefaultValue("25.00") BigDecimal outputUsdPerMtok) {

  public ExplainerProperties {
    if (!provider.matches("^(mock|anthropic|off)$")) {
      throw new IllegalArgumentException(
          "testgrid.explainer.provider must be mock, anthropic or off");
    }
    if (!model.matches("^[a-z0-9][a-z0-9.-]{0,63}$")) {
      throw new IllegalArgumentException("testgrid.explainer.model must be a model id");
    }
    if (!baseUrl.matches("^https?://[A-Za-z0-9.:\\[\\]-]+(/[A-Za-z0-9._/-]*)?$")) {
      throw new IllegalArgumentException("testgrid.explainer.base-url must be an http(s) origin");
    }
    if (maxOutputTokens < 256 || maxOutputTokens > 16_000) {
      throw new IllegalArgumentException("testgrid.explainer.max-output-tokens must be 256..16000");
    }
    if (timeout.isNegative() || timeout.isZero() || timeout.compareTo(Duration.ofMinutes(2)) > 0) {
      throw new IllegalArgumentException("testgrid.explainer.timeout must be in (0, 2m]");
    }
    if (maxEvidenceBytes < 1024 || maxEvidenceBytes > 16_384) {
      throw new IllegalArgumentException(
          "testgrid.explainer.max-evidence-bytes must be 1024..16384");
    }
    if (dailyRequestCap < 0 || dailyRequestCap > 10_000) {
      throw new IllegalArgumentException("testgrid.explainer.daily-request-cap must be 0..10000");
    }
    if (dailyCostCapUsd.signum() < 0 || dailyCostCapUsd.compareTo(BigDecimal.valueOf(1000)) > 0) {
      throw new IllegalArgumentException("testgrid.explainer.daily-cost-cap-usd must be 0..1000");
    }
    if (inputUsdPerMtok.signum() < 0 || outputUsdPerMtok.signum() < 0) {
      throw new IllegalArgumentException("testgrid.explainer prices must not be negative");
    }
  }

  /** The key never appears in logs or {@code toString()}. */
  @Override
  public String toString() {
    return "ExplainerProperties[provider="
        + provider
        + ", model="
        + model
        + ", apiKey="
        + (apiKey.isEmpty() ? "unset" : "set")
        + "]";
  }

  long dailyCostCapMicroUsd() {
    return dailyCostCapUsd.movePointRight(6).longValue();
  }

  /** Micro-dollars for this many tokens at the configured (ceiling) prices, rounded up. */
  long costMicroUsd(long inputTokens, long outputTokens) {
    // usd per Mtok == micro-usd per token
    return inputUsdPerMtok
        .multiply(BigDecimal.valueOf(inputTokens))
        .add(outputUsdPerMtok.multiply(BigDecimal.valueOf(outputTokens)))
        .setScale(0, java.math.RoundingMode.CEILING)
        .longValue();
  }
}

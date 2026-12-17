package dev.testgrid.api.explainer;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.core.JsonValue;
import com.anthropic.errors.AnthropicIoException;
import com.anthropic.errors.AnthropicServiceException;
import com.anthropic.models.beta.AnthropicBeta;
import com.anthropic.models.beta.messages.BetaJsonOutputFormat;
import com.anthropic.models.beta.messages.BetaMessage;
import com.anthropic.models.beta.messages.BetaOutputConfig;
import com.anthropic.models.beta.messages.BetaStopReason;
import com.anthropic.models.beta.messages.BetaTextBlock;
import com.anthropic.models.beta.messages.BetaUsage;
import com.anthropic.models.beta.messages.MessageCreateParams;
import dev.testgrid.api.domain.FailureCategory;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

/**
 * PRD-15 FR-4: the opt-in provider, Claude through Anthropic's official Java SDK (ADR-009).
 *
 * <ul>
 *   <li>The key is passed explicitly from {@code ANTHROPIC_API_KEY}; the SDK's own credential
 *       discovery ({@code fromEnv()}, CLI profiles) is not used, so nothing else on the host is
 *       picked up.
 *   <li>One attempt per request ({@code maxRetries(0)}) with a timeout, so a request's cost and
 *       latency are bounded by the reservation the service made before calling.
 *   <li>Structured output (a JSON schema) shapes the answer; {@link ExplanationValidator} still
 *       checks it, since the schema can't know which source ids were sent.
 *   <li>Server-side refusal fallbacks are on by default; a refusal that still ends the turn is a
 *       {@code FAILED} explanation.
 * </ul>
 *
 * Nothing the provider returns on an error is logged or stored, only its HTTP status.
 */
final class AnthropicExplainer implements Explainer, AutoCloseable {

  private static final Logger log = LoggerFactory.getLogger(AnthropicExplainer.class);

  private final ExplainerProperties props;
  private final AnthropicClient client;

  AnthropicExplainer(ExplainerProperties props) {
    this.props = props;
    this.client =
        AnthropicOkHttpClient.builder()
            .apiKey(props.apiKey())
            .baseUrl(props.baseUrl())
            .timeout(props.timeout())
            .maxRetries(0)
            .build();
  }

  @Override
  public ExplainerProvider provider() {
    return ExplainerProvider.ANTHROPIC;
  }

  @Override
  public String model() {
    return props.model();
  }

  @Override
  public Result explain(Evidence evidence, String evidenceJson) {
    MessageCreateParams.Builder params =
        MessageCreateParams.builder()
            .model(props.model())
            .maxTokens(props.maxOutputTokens())
            .system(ExplainerPrompt.SYSTEM)
            .addUserMessage(ExplainerPrompt.user(evidenceJson))
            .outputConfig(
                BetaOutputConfig.builder()
                    // A short, bounded classification-and-summary: low effort keeps it cheap.
                    .effort(BetaOutputConfig.Effort.LOW)
                    .format(BetaJsonOutputFormat.builder().schema(schema()).build())
                    .build());
    if (props.fallbacks()) {
      params.fallbacksDefault().addBeta(AnthropicBeta.SERVER_SIDE_FALLBACK_2026_07_01);
    }
    BetaMessage message;
    try {
      message = client.beta().messages().create(params.build());
    } catch (AnthropicServiceException e) {
      log.warn("explainer provider answered HTTP {}", e.statusCode());
      return new Result.Failed("the provider answered HTTP " + e.statusCode(), 0, 0);
    } catch (AnthropicIoException e) {
      log.warn("explainer provider unreachable or timed out ({})", e.getClass().getSimpleName());
      return new Result.Failed("the provider did not answer in time", 0, 0);
    } catch (RuntimeException e) {
      log.warn("explainer provider call failed ({})", e.getClass().getSimpleName());
      return new Result.Failed("the provider call failed", 0, 0);
    }
    BetaUsage usage = message.usage();
    long in =
        usage.inputTokens()
            + usage.cacheCreationInputTokens().orElse(0L)
            + usage.cacheReadInputTokens().orElse(0L);
    long out = usage.outputTokens();
    BetaStopReason stop = message.stopReason().orElse(null);
    if (BetaStopReason.REFUSAL.equals(stop)) {
      return new Result.Failed("the model declined to answer", in, out);
    }
    if (BetaStopReason.MAX_TOKENS.equals(stop)) {
      return new Result.Failed("the answer was cut off at the output token limit", in, out);
    }
    String text =
        message.content().stream()
            .flatMap(block -> block.text().stream())
            .map(BetaTextBlock::text)
            .collect(Collectors.joining());
    return new Result.Replied(text, in, out);
  }

  /** The response schema of {@link ExplanationValidator}, minus what JSON Schema can't express. */
  static BetaJsonOutputFormat.Schema schema() {
    List<String> categories = Arrays.stream(FailureCategory.values()).map(Enum::name).toList();
    return BetaJsonOutputFormat.Schema.builder()
        .putAdditionalProperty("type", JsonValue.from("object"))
        .putAdditionalProperty(
            "properties",
            JsonValue.from(
                Map.of(
                    "summary", Map.of("type", "string"),
                    "suspectedCategory", Map.of("type", "string", "enum", categories),
                    "citations", Map.of("type", "array", "items", Map.of("type", "string")),
                    "confidence", Map.of("type", "number"),
                    "uncertainty", Map.of("type", "string"))))
        .putAdditionalProperty(
            "required",
            JsonValue.from(
                List.of("summary", "suspectedCategory", "citations", "confidence", "uncertainty")))
        .putAdditionalProperty("additionalProperties", JsonValue.from(false))
        .build();
  }

  @Override
  public void close() {
    client.close();
  }
}

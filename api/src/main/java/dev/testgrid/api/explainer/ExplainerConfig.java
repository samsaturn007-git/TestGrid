package dev.testgrid.api.explainer;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/** Picks the explainer from {@link ExplainerProperties#provider()} (PRD-15 FR-4). */
@Configuration(proxyBeanMethods = false)
class ExplainerConfig {

  private static final Logger log = LoggerFactory.getLogger(ExplainerConfig.class);

  @Bean(destroyMethod = "")
  ExplainerAvailability explainerAvailability(ExplainerProperties props) {
    ExplainerAvailability availability =
        switch (props.provider()) {
          case "off" -> ExplainerAvailability.none("the explainer is turned off on this server");
          case "anthropic" ->
              props.apiKey().isBlank()
                  ? ExplainerAvailability.none(
                      "the anthropic provider is configured but ANTHROPIC_API_KEY is not set")
                  : ExplainerAvailability.of(new AnthropicExplainer(props));
          default -> ExplainerAvailability.of(new MockExplainer());
        };
    if (availability.available()) {
      log.info(
          "explainer provider {} model {} (each project must still opt in)",
          availability.explainer().provider(),
          availability.explainer().model());
    } else {
      log.info("explainer unavailable: {}", availability.reason());
    }
    return availability;
  }

  /** Closes the provider's HTTP client on shutdown. */
  @Bean
  AutoCloseable explainerCloser(ExplainerAvailability availability) {
    return () -> {
      if (availability.explainer() instanceof AutoCloseable closeable) {
        closeable.close();
      }
    };
  }
}

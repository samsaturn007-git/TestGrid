package dev.testgrid.api.explainer;

import dev.testgrid.api.failure.FailureGroupView;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import tools.jackson.databind.DeserializationFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The labelled groups of {@code explainer/labelled-groups.json} (PRD-15 FR-6): three recorded from
 * a real run ({@code demo-data/responses.json}), two synthetic ones shaped like the PRD-07
 * PRODUCT_DEFECT and BROWSER_LAUNCH scenarios, and the prompt-injection fixture. Each says where it
 * came from in {@code source}.
 */
final class ExplainerFixtures {

  record Labelled(
      String name,
      String scenario,
      String label,
      String source,
      FailureGroupView group,
      Map<UUID, LogTail> logs) {}

  static final JsonMapper MAPPER =
      JsonMapper.builder().disable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES).build();

  private ExplainerFixtures() {}

  static List<Labelled> all() {
    try (InputStream in =
        ExplainerFixtures.class.getResourceAsStream("/explainer/labelled-groups.json")) {
      JsonNode root = MAPPER.readTree(in);
      return root.valueStream()
          .map(node -> {
            Map<UUID, LogTail> logs = new LinkedHashMap<>();
            node.get("logs")
                .properties()
                .forEach(e -> {
                  UUID id = UUID.fromString(e.getKey());
                  logs.put(
                      id, LogTail.of(id, e.getValue().asString().getBytes(StandardCharsets.UTF_8)));
                });
            return new Labelled(
                node.get("name").asString(),
                node.get("scenario").asString(),
                node.get("label").asString(),
                node.get("source").asString(),
                MAPPER.treeToValue(node.get("group"), FailureGroupView.class),
                logs);
          })
          .toList();
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  static Labelled named(String name) {
    return all().stream().filter(l -> l.name().equals(name)).findFirst().orElseThrow();
  }
}

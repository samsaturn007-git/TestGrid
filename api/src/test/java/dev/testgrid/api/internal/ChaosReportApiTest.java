package dev.testgrid.api.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;

/**
 * PRD-10 FR-6 (N47): the chaos reports, read-only, from a folder laid out as the runner writes it.
 * The fixture is a real results.json from the T4 live run (all ten drills, once).
 */
@TestPropertySource(properties = "testgrid.chaos.mode=enabled")
class ChaosReportApiTest extends WorkerApiTestBase {

  private static final Path ROOT = folder();

  private static Path folder() {
    try {
      Path root = Files.createTempDirectory("tg-chaos-reports");
      Path good = Files.createDirectories(root.resolve("2026-12-07"));
      Files.copy(
          Path.of("src/test/resources/chaos-reports/2026-12-07/results.json"),
          good.resolve("results.json"));
      // Not the runner's shape: skipped, never half-served.
      Files.writeString(
          Files.createDirectories(root.resolve("2026-12-01")).resolve("results.json"), "{\"id\":");
      // Not a report name: never looked at.
      Files.writeString(
          Files.createDirectories(root.resolve("notes")).resolve("results.json"), "{}");
      return root;
    } catch (IOException e) {
      throw new UncheckedIOException(e);
    }
  }

  @DynamicPropertySource
  static void reportsRoot(DynamicPropertyRegistry registry) {
    registry.add("testgrid.chaos.reports-root", ROOT::toString);
  }

  @Test
  void listsTheReportsTheRunnerWrote() {
    var response = get(publicPort, "/api/v1/chaos/reports");
    assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
    assertThat((List<String>) JsonPath.read(response.body(), "$.items[*].id"))
        .containsExactly("2026-12-07");
    assertThat((Integer) JsonPath.read(response.body(), "$.items[0].drills")).isEqualTo(10);
    assertThat((Integer) JsonPath.read(response.body(), "$.items[0].iterations")).isEqualTo(10);
    assertThat((Integer) JsonPath.read(response.body(), "$.items[0].passed")).isEqualTo(10);
    assertThat((String) JsonPath.read(response.body(), "$.items[0].command"))
        .isEqualTo("make chaos DRILL=all REPEAT=1");
  }

  @Test
  void oneReportHasTheScoreboardTheEnvironmentAndEveryIteration() {
    String body = get(publicPort, "/api/v1/chaos/reports/2026-12-07").body();
    assertThat((List<String>) JsonPath.read(body, "$.drills[*].drill"))
        .hasSize(10)
        .startsWith("d01-worker-kill-claimed")
        .endsWith("d10-browser-launch-failure");
    assertThat((Boolean) JsonPath.read(body, "$.drills[0].consistent")).isTrue();
    assertThat((Integer) JsonPath.read(body, "$.drills[0].recoveryMaxMs")).isPositive();
    assertThat((String) JsonPath.read(body, "$.environment.CPU")).contains("Apple M4");
    assertThat((List<Object>) JsonPath.read(body, "$.iterations[0].invariants")).hasSize(9);
    assertThat((List<Integer>) JsonPath.read(body, "$.iterations[*].invariants[*].violations"))
        .containsOnly(0);
    // D5 has two runs, each with its own recovery time.
    assertThat((List<Object>) JsonPath.read(body, "$.iterations[4].runs")).hasSize(2);
    assertThat((Integer) JsonPath.read(body, "$.iterations[4].runs[0].recoveryMs")).isPositive();
  }

  @Test
  void onlyReportShapedIdsAreRead() {
    for (String id : List.of("2026-12-01", "notes", "2026-12-08")) {
      assertThat(get(publicPort, "/api/v1/chaos/reports/" + id).statusCode()).as(id).isEqualTo(404);
    }
    // A dot segment or an encoded slash never reaches the store: Spring Security's firewall
    // (PRD-12) or the web server refuses it first.
    assertThat(get(publicPort, "/api/v1/chaos/reports/..").statusCode()).isIn(400, 404);
    assertThat(get(publicPort, "/api/v1/chaos/reports/2026-12-07%2F..").statusCode())
        .isIn(400, 404);
  }

  @Test
  void capabilitiesSayChaosIsOn() {
    String body = get(publicPort, "/api/v1/capabilities").body();
    assertThat((Boolean) JsonPath.read(body, "$.chaos")).isTrue();
  }
}

package dev.testgrid.api.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;

/**
 * PRD-11 FR-1 end to end: completions roll PASSED durations into duration_stats (last k, here k =
 * 3), and a new run's target is predicted from them, with the weakest source it needed.
 */
@TestPropertySource(
    properties = {"testgrid.duration.window=3", "testgrid.duration.default-case-ms=7000"})
class DurationApiTest extends WorkerApiTestBase {

  private static String passed(String caseKey, int ms) {
    return "{\"caseKey\":\""
        + caseKey
        + "\",\"status\":\"PASSED\",\"durationMs\":"
        + ms
        + ",\"retryCount\":0,\"errorClass\":null,\"errorMessage\":null}";
  }

  /** One finished checkout-smoke run on chromium, every case at `ms` except the overrides. */
  private void finishRun(int ms, Map<String, String> overrides) {
    createRun("checkout-smoke", "PASS", "chromium");
    Claim claim = claim("chromium");
    start(claim);
    Map<String, String> results = new LinkedHashMap<>();
    for (String c : CHECKOUT_CASES) results.put(c, passed(c, ms));
    results.putAll(overrides);
    var done =
        complete(
            claim, "k-" + claim.attemptId(), "COMPLETED_WITH_RESULTS", checkoutResults(results));
    assertThat(done.statusCode()).as(done.body()).isEqualTo(200);
  }

  private Map<String, Object> stats(String caseKey) {
    return jdbc.sql(
            "SELECT sample_count, p50_ms, p90_ms FROM duration_stats WHERE case_key = :c"
                + " AND engine = 'chromium'")
        .param("c", caseKey)
        .query()
        .singleRow();
  }

  private String target(String runId, String field) {
    return String.valueOf(
        (Object)
            JsonPath.read(
                get(publicPort, "/api/v1/runs/" + runId).body(), "$.targets[0]." + field));
  }

  @Test
  void aNewRunWithoutHistoryIsPredictedFromTheDefault() {
    String runId = createRun("checkout-smoke", "PASS", "chromium");
    // Six cases, no history, no manifest expectation: 6 × the 7000 ms default.
    assertThat(target(runId, "predictedMs")).isEqualTo("42000");
    assertThat(target(runId, "predictionSource")).isEqualTo("DEFAULT");
  }

  @Test
  void passedDurationsRollUpOverTheLastKAndFeedThePrediction() {
    for (int ms : List.of(1000, 2000, 3000, 4000)) finishRun(ms, Map.of());
    // k = 3: the last three PASSED durations of cart-total are 2000, 3000, 4000.
    assertThat(stats("cart-total"))
        .containsEntry("sample_count", 3)
        .containsEntry("p50_ms", 3000)
        .containsEntry("p90_ms", 4000);
    String runId = createRun("checkout-smoke", "PASS", "chromium");
    assertThat(target(runId, "predictedMs")).isEqualTo(String.valueOf(6 * 3000));
    assertThat(target(runId, "predictionSource")).isEqualTo("HISTORY");
  }

  @Test
  void aFailedResultIsNotADuration() {
    finishRun(
        1000,
        Map.of(
            "cart-total",
            "{\"caseKey\":\"cart-total\",\"status\":\"FAILED\",\"durationMs\":99000,\"retryCount\":0,"
                + "\"errorClass\":\"ASSERTION\",\"errorMessage\":\"no\"}"));
    assertThat(count("SELECT count(*) FROM duration_stats WHERE case_key = 'cart-total'")).isZero();
    assertThat(count("SELECT count(*) FROM duration_stats")).isEqualTo(5);
    // cart-total has no history of its own: it takes the suite median of the other five.
    String runId = createRun("checkout-smoke", "PASS", "chromium");
    assertThat(target(runId, "predictedMs")).isEqualTo(String.valueOf(6 * 1000));
    assertThat(target(runId, "predictionSource")).isEqualTo("SUITE_MEDIAN");
  }

  @Test
  void historyIsPerEngine() {
    finishRun(1000, Map.of());
    String runId = createRun("checkout-smoke", "PASS", "firefox");
    assertThat(target(runId, "predictionSource")).isEqualTo("DEFAULT");
  }
}

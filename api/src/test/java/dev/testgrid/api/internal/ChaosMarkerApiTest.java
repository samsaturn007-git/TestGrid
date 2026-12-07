package dev.testgrid.api.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;

/**
 * PRD-10 T1 (N48): the runner marks an injected fault on the run's event log; the marker is a
 * {@code FAULT_INJECTED} event on the database clock, visible in the timeline like any other.
 */
@TestPropertySource(properties = "testgrid.chaos.mode=enabled")
class ChaosMarkerApiTest extends WorkerApiTestBase {

  private static String marker(String runId, String targetId, String drill, String fault, int n) {
    return "{\"runId\":\""
        + runId
        + "\","
        + (targetId == null ? "" : "\"targetId\":\"" + targetId + "\",")
        + "\"drill\":\""
        + drill
        + "\",\"fault\":\""
        + fault
        + "\",\"iteration\":"
        + n
        + "}";
  }

  @Test
  void aMarkerIsAFaultInjectedEventOnTheRun() {
    String runId = createRun("checkout-smoke", "PASS", "chromium");
    String targetId =
        jdbc.sql("SELECT id::text FROM run_targets WHERE run_id = CAST(:r AS uuid)")
            .param("r", runId)
            .query(String.class)
            .single();

    var response =
        internalPost(
            "/internal/v1/chaos/markers",
            marker(runId, targetId, "d07-zombie-worker", "sigstop", 3));

    assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
    assertThat((String) JsonPath.read(response.body(), "$.runId")).isEqualTo(runId);
    String payload =
        jdbc.sql(
                "SELECT payload::text FROM run_events WHERE run_id = CAST(:r AS uuid)"
                    + " AND type = 'FAULT_INJECTED' AND target_id = CAST(:t AS uuid)")
            .param("r", runId)
            .param("t", targetId)
            .query(String.class)
            .single();
    assertThat((String) JsonPath.read(payload, "$.drill")).isEqualTo("d07-zombie-worker");
    assertThat((String) JsonPath.read(payload, "$.fault")).isEqualTo("sigstop");
    assertThat((Integer) JsonPath.read(payload, "$.iteration")).isEqualTo(3);
    String timeline = get(publicPort, "/api/v1/runs/" + runId + "/timeline").body();
    assertThat(timeline).contains("FAULT_INJECTED");
  }

  @Test
  void aRunWideMarkerNeedsNoTarget() {
    String runId = createRun("checkout-smoke", "PASS", "chromium");
    var response =
        internalPost(
            "/internal/v1/chaos/markers",
            marker(runId, null, "d05-broker-restart", "restart-rabbitmq", 1));
    assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
  }

  @Test
  void onlyCatalogueShapedValuesAreAccepted() {
    String runId = createRun("checkout-smoke", "PASS", "chromium");
    for (String drill :
        List.of("d11-made-up", "D07-zombie", "d07", "d07-../x", "d07-zombie worker")) {
      assertThat(
              internalPost("/internal/v1/chaos/markers", marker(runId, null, drill, "x", 1))
                  .statusCode())
          .as(drill)
          .isEqualTo(400);
    }
    assertThat(
            internalPost(
                    "/internal/v1/chaos/markers",
                    marker(runId, null, "d01-worker-kill-claimed", "rm -rf", 1))
                .statusCode())
        .isEqualTo(400);
    assertThat(
            internalPost(
                    "/internal/v1/chaos/markers",
                    marker(runId, null, "d01-worker-kill-claimed", "sigkill", 0))
                .statusCode())
        .isEqualTo(400);
  }

  @Test
  void anUnknownRunOrSomeoneElsesTargetIs404() {
    String runId = createRun("checkout-smoke", "PASS", "chromium");
    String otherRun = createRun("checkout-smoke", "PASS", "firefox");
    String otherTarget =
        jdbc.sql("SELECT id::text FROM run_targets WHERE run_id = CAST(:r AS uuid)")
            .param("r", otherRun)
            .query(String.class)
            .single();
    assertThat(
            internalPost(
                    "/internal/v1/chaos/markers",
                    marker(UUID.randomUUID().toString(), null, "d01-worker-kill-claimed", "x", 1))
                .statusCode())
        .isEqualTo(404);
    assertThat(
            internalPost(
                    "/internal/v1/chaos/markers",
                    marker(runId, otherTarget, "d01-worker-kill-claimed", "x", 1))
                .statusCode())
        .isEqualTo(404);
    assertThat(count("SELECT count(*) FROM run_events WHERE type = 'FAULT_INJECTED'")).isZero();
  }

  @Test
  void theHooksNeedTheServiceToken() {
    String runId = createRun("checkout-smoke", "PASS", "chromium");
    var response =
        post(
            internalPort(),
            "/internal/v1/chaos/markers",
            marker(runId, null, "d01-worker-kill-claimed", "sigkill", 1),
            null);
    assertThat(response.statusCode()).isEqualTo(401);
  }
}

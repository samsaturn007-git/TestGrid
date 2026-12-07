package dev.testgrid.api.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.UUID;
import org.junit.jupiter.api.Test;

/** PRD-10 FR-1 (N46): with chaos off (the default), the hooks don't exist: {@code 404}. */
class ChaosDisabledApiTest extends WorkerApiTestBase {

  @Test
  void theHooksAre404WhenChaosIsOff() {
    String runId = createRun("checkout-smoke", "PASS", "chromium");
    var marker =
        internalPost(
            "/internal/v1/chaos/markers",
            "{\"runId\":\""
                + runId
                + "\",\"drill\":\"d01-worker-kill-claimed\",\"fault\":\"sigkill\",\"iteration\":1}");
    assertThat(marker.statusCode()).as(marker.body()).isEqualTo(404);
    var republish =
        internalPost(
            "/internal/v1/chaos/republish",
            "{\"targetId\":\"" + UUID.randomUUID() + "\",\"copies\":1}");
    assertThat(republish.statusCode()).isEqualTo(404);
    assertThat(count("SELECT count(*) FROM run_events WHERE type = 'FAULT_INJECTED'")).isZero();
  }

  @Test
  void theReportsAre404AndCapabilitiesSayOff() {
    assertThat(get(publicPort, "/api/v1/chaos/reports").statusCode()).isEqualTo(404);
    assertThat(get(publicPort, "/api/v1/chaos/reports/2026-12-07").statusCode()).isEqualTo(404);
    assertThat(get(publicPort, "/api/v1/capabilities").body()).contains("\"chaos\":false");
  }
}

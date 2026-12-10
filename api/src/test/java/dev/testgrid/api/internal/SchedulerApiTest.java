package dev.testgrid.api.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import dev.testgrid.api.support.TestTokens;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import org.junit.jupiter.api.Test;

/**
 * PRD-11 FR-2 / T2 through the real API: {@code GET} / {@code PUT /api/v1/scheduler} under the
 * local profile (CONFLICT_REGISTER N54). The non-local refusal is in {@code SchedulerSettingsTest}
 * and the token refusal in {@code ApiTokenApiTest}.
 */
class SchedulerApiTest extends WorkerApiTestBase {

  private static final String PATH = "/api/v1/scheduler";

  private HttpResponse<String> put(String body) {
    try {
      return http.send(
          HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + publicPort + PATH))
              .header("Content-Type", "application/json")
              .header("Authorization", TestTokens.BEARER_ADMIN)
              .PUT(HttpRequest.BodyPublishers.ofString(body))
              .build(),
          HttpResponse.BodyHandlers.ofString());
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  private static String body(String policy, String weight, int cap, String reason) {
    return "{\"policy\":\""
        + policy
        + "\",\"agingWeight\":"
        + weight
        + ",\"globalMaxSessions\":"
        + cap
        + ",\"reason\":\""
        + reason
        + "\"}";
  }

  private long audits() {
    return count("SELECT count(*) FROM audit_events WHERE action = 'SCHEDULER_CHANGED'");
  }

  @Test
  void getShowsTheSettingsInForce() {
    var response = get(publicPort, PATH);
    assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
    assertThat((String) JsonPath.read(response.body(), "$.policy")).isEqualTo("FIFO");
    assertThat((Integer) JsonPath.read(response.body(), "$.globalMaxSessions")).isEqualTo(3);
    assertThat(((Number) JsonPath.read(response.body(), "$.agingWeight")).doubleValue()).isZero();
    assertThat((Integer) JsonPath.read(response.body(), "$.maxAttempts")).isPositive();
    assertThat((Integer) JsonPath.read(response.body(), "$.leaseTtlSeconds")).isPositive();
  }

  @Test
  void putSwitchesToLptAgingAndAuditsTheReason() {
    int before = JsonPath.read(get(publicPort, PATH).body(), "$.version");

    var response = put(body("LPT_AGING", "0.5", 2, "benchmark run A"));

    assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
    assertThat((String) JsonPath.read(response.body(), "$.policy")).isEqualTo("LPT_AGING");
    assertThat(((Number) JsonPath.read(response.body(), "$.agingWeight")).doubleValue())
        .isEqualTo(0.5);
    assertThat((Integer) JsonPath.read(response.body(), "$.globalMaxSessions")).isEqualTo(2);
    assertThat((Integer) JsonPath.read(response.body(), "$.version")).isEqualTo(before + 1);
    assertThat(
            jdbc.sql(
                    "SELECT policy || ' ' || aging_weight || ' ' || global_max_sessions FROM"
                        + " scheduler_settings")
                .query(String.class)
                .single())
        .isEqualTo("LPT_AGING 0.5 2");

    assertThat(audits()).isEqualTo(1);
    String metadata =
        jdbc.sql(
                "SELECT actor || ' ' || object_type || ' ' || metadata_redacted::text FROM"
                    + " audit_events WHERE action = 'SCHEDULER_CHANGED'")
            .query(String.class)
            .single();
    assertThat(metadata)
        .startsWith("admin scheduler_settings ")
        .contains("\"policy\": \"FIFO\"")
        .contains("\"policy\": \"LPT_AGING\"")
        .contains("\"toVersion\": " + (before + 1))
        .contains("benchmark run A");
  }

  @Test
  void sendingWhatIsInForceChangesNothing() {
    assertThat(put(body("LPT_AGING", "1", 3, "first")).statusCode()).isEqualTo(200);
    var again = put(body("LPT_AGING", "1.0", 3, "same again"));
    assertThat(again.statusCode()).as(again.body()).isEqualTo(200);
    assertThat(audits()).isEqualTo(1);
  }

  @Test
  void lptAgingWithoutAgingIsRefusedBecauseNothingWouldBoundTheWait() {
    var response = put(body("LPT_AGING", "0", 3, "pure LPT"));
    assertThat(response.statusCode()).as(response.body()).isEqualTo(400);
    assertThat(response.body()).contains("validation-failed").contains("agingWeight");
    assertThat(audits()).isZero();
  }

  @Test
  void badBodiesAre400AndChangeNothing() {
    String[] bodies = {
      body("LPT_AGING", "1", 3, " "),
      body("LPT_AGING", "1", 0, "cap"),
      body("LPT_AGING", "1", 65, "cap"),
      body("LPT_AGING", "-1", 3, "weight"),
      body("LPT_AGING", "1001", 3, "weight"),
      body("SJF", "1", 3, "policy"),
      body("FIFO", "1", 3, "x".repeat(501)),
      "{\"policy\":\"FIFO\",\"agingWeight\":0,\"globalMaxSessions\":3}",
      "{\"policy\":\"FIFO\",\"agingWeight\":0,\"globalMaxSessions\":3,\"reason\":\"r\","
          + "\"maxAttempts\":5}",
      "{\"policy\":0,\"agingWeight\":0,\"globalMaxSessions\":3,\"reason\":\"r\"}",
    };
    for (String bad : bodies) {
      var response = put(bad);
      assertThat(response.statusCode()).as(bad + " → " + response.body()).isEqualTo(400);
    }
    assertThat(audits()).isZero();
    assertThat((String) JsonPath.read(get(publicPort, PATH).body(), "$.policy")).isEqualTo("FIFO");
  }
}

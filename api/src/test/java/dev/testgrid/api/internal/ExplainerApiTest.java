package dev.testgrid.api.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import dev.testgrid.api.project.LocalProject;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * PRD-15 through the real API with the default, offline mock provider: consent, the explanation and
 * its feedback, the caps, and the scopes. The provider path is ExplainerProviderApiTest.
 */
class ExplainerApiTest extends ExplainerTestSupport {

  @Test
  void ac1TheExplainerIsOffUntilAProjectOptsIn() {
    var settings = call("GET", SETTINGS, null, null);
    assertThat(settings.statusCode()).isEqualTo(200);
    assertThat((Boolean) JsonPath.read(settings.body(), "$.enabled")).isFalse();
    assertThat((Boolean) JsonPath.read(settings.body(), "$.available")).isTrue();
    assertThat((String) JsonPath.read(settings.body(), "$.provider")).isEqualTo("MOCK");
    assertThat((Integer) JsonPath.read(settings.body(), "$.maxEvidenceBytes")).isEqualTo(8192);

    Group group = productDefect("1 failed");
    var refused = explain(group.id(), null);
    assertThat(refused.statusCode()).isEqualTo(409);
    assertThat((String) JsonPath.read(refused.body(), "$.type"))
        .endsWith("/problems/explainer-disabled");
    assertThat(count("SELECT count(*) FROM failure_explanations")).isZero();
    assertThat(count("SELECT count(*) FROM explainer_usage")).isZero();
  }

  @Test
  void fr1OnlyAnAdminCanConsentWithAReasonAndTheChangeIsAudited() {
    String ui =
        newToken(
            "exp-ui",
            "[\"runs:read\",\"runs:write\",\"quality:read\",\"quarantine:write\",\"policy:write\",\"baseline:write\"]");
    var forbidden = call("PUT", SETTINGS, "{\"enabled\":true,\"reason\":\"please\"}", ui);
    assertThat(forbidden.statusCode()).isEqualTo(403);
    assertThat(call("PUT", SETTINGS, "{\"enabled\":true,\"reason\":\"  \"}", null).statusCode())
        .isEqualTo(400);
    assertThat(call("PUT", SETTINGS, "{\"enabled\":true}", null).statusCode()).isEqualTo(400);
    assertThat(
            call("PUT", SETTINGS, "{\"enabled\":true,\"reason\":\"r\",\"provider\":\"x\"}", null)
                .statusCode())
        .isEqualTo(400);
    assertThat(
            call(
                    "PUT",
                    "/api/v1/projects/" + UUID.randomUUID() + "/explainer",
                    "{\"enabled\":true,\"reason\":\"r\"}",
                    null)
                .statusCode())
        .isEqualTo(404);

    var on = call("PUT", SETTINGS, "{\"enabled\":true,\"reason\":\"triage trial\"}", null);
    assertThat(on.statusCode()).as(on.body()).isEqualTo(200);
    assertThat((Boolean) JsonPath.read(on.body(), "$.enabled")).isTrue();
    assertThat((Integer) JsonPath.read(on.body(), "$.version")).isEqualTo(1);
    // The same value again changes nothing and is not audited twice.
    call("PUT", SETTINGS, "{\"enabled\":true,\"reason\":\"again\"}", null);
    var audit =
        jdbc.sql(
                "SELECT metadata_redacted::text FROM audit_events WHERE action ="
                    + " 'EXPLAINER_SETTINGS_CHANGED' AND object_id = :p")
            .param("p", LocalProject.ID)
            .query(String.class)
            .list();
    assertThat(audit).hasSize(1);
    assertThat(audit.getFirst()).contains("\"reason\": \"triage trial\"").contains("\"to\": true");

    var off = call("PUT", SETTINGS, "{\"enabled\":false,\"reason\":\"trial over\"}", null);
    assertThat((Boolean) JsonPath.read(off.body(), "$.enabled")).isFalse();
  }

  @Test
  void fr3AMockExplanationIsAcceptedCitesWhatWasSentAndIsLabelled() {
    enable();
    Group group = productDefect("Running 6 tests\n  ✘ cart-total\n  1 failed");
    String writer = newToken("exp-writer", "[\"runs:read\",\"runs:write\"]");
    var created = explain(group.id(), writer);
    assertThat(created.statusCode()).as(created.body()).isEqualTo(201);
    String body = created.body();
    assertThat((String) JsonPath.read(body, "$.notice"))
        .isEqualTo("AI-generated suggestion — verify with evidence");
    assertThat((String) JsonPath.read(body, "$.outcome")).isEqualTo("ACCEPTED");
    assertThat((String) JsonPath.read(body, "$.provider")).isEqualTo("MOCK");
    assertThat((String) JsonPath.read(body, "$.suspectedCategory")).isEqualTo("PRODUCT_SUSPECTED");
    assertThat((Object) JsonPath.read(body, "$.outcomeReason")).isNull();
    assertThat((Integer) JsonPath.read(body, "$.evidence.bytes")).isBetween(1, 8192);
    List<String> sent = JsonPath.read(body, "$.evidence.sources[*].id");
    List<String> cited = JsonPath.read(body, "$.citations[*].id");
    assertThat(sent).contains("G1", "O1", "L1");
    assertThat(sent).containsAll(cited);
    assertThat(cited).isNotEmpty();
    assertThat(
            (String) JsonPath.read(body, "$.evidence.sources[?(@.id=='L1')].artifactId").toString())
        .contains(group.artifactIds().get("log-$83.49"));
    assertThat(body)
        .doesNotContain(BEARER_IN_MESSAGE)
        .doesNotContain(group.artifactIds().get("screenshot-$83.49"))
        .doesNotContain(group.artifactIds().get("trace-$83.49"));
    assertThat((String) JsonPath.read(body, "$.requestedBy")).isEqualTo("exp-writer");
    assertThat(((Number) JsonPath.read(body, "$.usage.estimatedCostUsd")).doubleValue()).isZero();

    var list = call("GET", "/api/v1/failure-groups/" + group.id() + "/explanations", null, null);
    assertThat(list.statusCode()).isEqualTo(200);
    assertThat((List<String>) JsonPath.read(list.body(), "$.items[*].id"))
        .containsExactly((String) JsonPath.read(body, "$.id"));
    assertThat(count("SELECT requests FROM explainer_usage")).isEqualTo(1);
  }

  @Test
  void fr5FeedbackIsOneVotePerCallerAndNeedsRunsWrite() {
    enable();
    Group group = productDefect("1 failed");
    String id = JsonPath.read(explain(group.id(), null).body(), "$.id");
    String path = "/api/v1/explanations/" + id + "/feedback";
    String writer = newToken("exp-voter", "[\"runs:read\",\"runs:write\"]");
    String reader = newToken("exp-reader", "[\"runs:read\"]");

    assertThat(call("PUT", path, "{\"helpful\":true}", reader).statusCode()).isEqualTo(403);
    assertThat(call("PUT", path, "{\"helpful\":\"yes\"}", writer).statusCode()).isEqualTo(400);
    assertThat(call("PUT", path, "{}", writer).statusCode()).isEqualTo(400);
    var up = call("PUT", path, "{\"helpful\":true}", writer);
    assertThat(up.statusCode()).as(up.body()).isEqualTo(200);
    assertThat((Integer) JsonPath.read(up.body(), "$.feedback.helpful")).isEqualTo(1);
    assertThat((Boolean) JsonPath.read(up.body(), "$.feedback.mine")).isTrue();
    var down = call("PUT", path, "{\"helpful\":false}", writer);
    assertThat((Integer) JsonPath.read(down.body(), "$.feedback.helpful")).isZero();
    assertThat((Integer) JsonPath.read(down.body(), "$.feedback.unhelpful")).isEqualTo(1);
    call("PUT", path, "{\"helpful\":true}", null);
    var both = call("GET", "/api/v1/failure-groups/" + group.id() + "/explanations", null, writer);
    assertThat((Integer) JsonPath.read(both.body(), "$.items[0].feedback.helpful")).isEqualTo(1);
    assertThat((Integer) JsonPath.read(both.body(), "$.items[0].feedback.unhelpful")).isEqualTo(1);
    assertThat((Boolean) JsonPath.read(both.body(), "$.items[0].feedback.mine")).isFalse();
    assertThat(
            call(
                    "PUT",
                    "/api/v1/explanations/" + UUID.randomUUID() + "/feedback",
                    "{\"helpful\":true}",
                    writer)
                .statusCode())
        .isEqualTo(404);
  }

  @Test
  void fr4TheDailyRequestCapIs429WithRetryAfter() {
    enable();
    Group group = productDefect("1 failed");
    jdbc.sql(
            "INSERT INTO explainer_usage (project_id, day, requests, cost_micro_usd)"
                + " VALUES (:p, (now() AT TIME ZONE 'UTC')::date, 20, 0)")
        .param("p", LocalProject.ID)
        .update();
    var capped = explain(group.id(), null);
    assertThat(capped.statusCode()).isEqualTo(429);
    assertThat((String) JsonPath.read(capped.body(), "$.type")).endsWith("/problems/rate-limited");
    assertThat((String) JsonPath.read(capped.body(), "$.detail")).contains("20 of 20 requests");
    long retryAfter = Long.parseLong(capped.headers().firstValue("Retry-After").orElseThrow());
    assertThat(retryAfter).isBetween(1L, 86_400L);
    assertThat(count("SELECT count(*) FROM failure_explanations")).isZero();
    assertThat(count("SELECT requests FROM explainer_usage")).isEqualTo(20);
  }

  @Test
  void ai001AMockExplanationChangesNoTableOutsideItsOwn() {
    enable();
    Group group = productDefect("1 failed");
    List<String> qualityBefore = qualities(group);
    var before = digests();
    assertThat(explain(group.id(), null).statusCode()).isEqualTo(201);
    assertThat(digests()).isEqualTo(before);
    assertThat(qualities(group)).isEqualTo(qualityBefore);
  }

  @Test
  void anUnknownGroupIs404AndReadsNeedOnlyRunsRead() {
    enable();
    assertThat(explain(UUID.randomUUID(), null).statusCode()).isEqualTo(404);
    String reader = newToken("exp-reader2", "[\"runs:read\"]");
    Group group = productDefect("1 failed");
    assertThat(explain(group.id(), reader).statusCode()).isEqualTo(403);
    assertThat(
            call("GET", "/api/v1/failure-groups/" + group.id() + "/explanations", null, reader)
                .statusCode())
        .isEqualTo(200);
    assertThat(call("GET", SETTINGS, null, reader).statusCode()).isEqualTo(200);
    assertThat(
            call("GET", "/api/v1/failure-groups/" + UUID.randomUUID() + "/explanations", null, null)
                .statusCode())
        .isEqualTo(404);
  }
}

package dev.testgrid.api.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import dev.testgrid.api.project.LocalProject;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;

/**
 * PRD-12 FR-1, FR-2 through the real API: personal tokens (create, use, revoke, never stored or
 * listed in clear), CORS limited to the dashboard's origin, and per-token rate limits with
 * Retry-After (SEC-001). Every token here is a fake test value or one the API just made.
 */
@TestPropertySource(
    properties = {
      "testgrid.rate-limit.runs-per-minute=3",
      "testgrid.rate-limit.quarantines-per-minute=2",
      "testgrid.auth.web-origins=http://127.0.0.1:3000"
    })
class SecurityApiTest extends WorkerApiTestBase {

  private static final String RUNS = "/api/v1/projects/" + LocalProject.ID + "/runs";

  private HttpResponse<String> call(String method, String path, String body, String token) {
    var builder =
        HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + publicPort + path))
            .header("Content-Type", "application/json")
            .method(
                method,
                body == null
                    ? HttpRequest.BodyPublishers.noBody()
                    : HttpRequest.BodyPublishers.ofString(body));
    if (token != null) {
      builder.header("Authorization", "Bearer " + token);
    }
    try {
      return http.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  private String admin(String method, String path, String body) {
    var response = send(method, path, body);
    assertThat(response.statusCode()).as(response.body()).isLessThan(300);
    return response.body();
  }

  private static String runBody() {
    return "{\"suiteKey\":\"checkout-smoke\",\"targets\":[{\"executor\":\"LOCAL\",\"engine\":"
        + "\"chromium\"}],\"trigger\":\"MANUAL\",\"idempotencyKey\":\""
        + UUID.randomUUID()
        + "\"}";
  }

  private String newToken(String name, String scopes) {
    String created =
        admin(
            "POST",
            "/api/v1/tokens",
            "{\"name\":\"" + name + "\",\"scopes\":" + scopes + ",\"expiresInDays\":7}");
    return JsonPath.read(created, "$.secret");
  }

  @Test
  void sec001APersonalTokenWorksUntilRevokedAndIsNeverStoredOrListed() {
    jdbc.sql("DELETE FROM api_tokens WHERE kind = 'PERSONAL'").update();
    var created =
        send(
            "POST",
            "/api/v1/tokens",
            "{\"name\":\"alice\",\"scopes\":[\"runs:read\",\"runs:write\"],\"expiresInDays\":30}");
    assertThat(created.statusCode()).as(created.body()).isEqualTo(201);
    assertThat(created.headers().firstValue("Cache-Control")).contains("no-store");
    String secret = JsonPath.read(created.body(), "$.secret");
    String id = JsonPath.read(created.body(), "$.token.id");
    assertThat(secret).startsWith("tgp_").hasSize(47);
    assertThat((String) JsonPath.read(created.body(), "$.token.kind")).isEqualTo("PERSONAL");
    assertThat((String) JsonPath.read(created.body(), "$.token.createdBy")).isEqualTo("admin");

    assertThat(call("POST", RUNS, runBody(), secret).statusCode()).isEqualTo(202);
    // runs:write does not reach the gate's inputs or token management.
    assertThat(call("GET", "/api/v1/tokens", null, secret).statusCode()).isEqualTo(403);
    var policy =
        call("PUT", "/api/v1/projects/" + LocalProject.ID + "/quality-policy", "{}", secret);
    assertThat(policy.statusCode()).as(policy.body()).isEqualTo(403);
    assertThat(policy.body()).contains("token alice lacks policy:write");

    String everything =
        jdbc.sql("SELECT string_agg(t::text, '|') FROM api_tokens t").query(String.class).single();
    assertThat(everything).doesNotContain(secret);
    String listed = admin("GET", "/api/v1/tokens", null);
    assertThat(listed).contains("alice").doesNotContain(secret).doesNotContain("token_hash");
    assertThat(
            count(
                "SELECT count(*) FROM audit_events WHERE action = 'API_TOKEN_CREATED'"
                    + " AND actor = 'admin'"))
        .isEqualTo(1);

    assertThat(JsonPath.<String>read(admin("DELETE", "/api/v1/tokens/" + id, null), "$.revokedAt"))
        .isNotNull();
    var after = call("GET", "/api/v1/runs", null, secret);
    assertThat(after.statusCode()).isEqualTo(401);
    assertThat(after.body()).contains("revoked");
    // Revoking again changes nothing and writes no second audit row.
    admin("DELETE", "/api/v1/tokens/" + id, null);
    assertThat(count("SELECT count(*) FROM audit_events WHERE action = 'API_TOKEN_REVOKED'"))
        .isEqualTo(1);
  }

  @Test
  void tokenRequestsAreValidated() {
    jdbc.sql("DELETE FROM api_tokens WHERE kind = 'PERSONAL'").update();
    for (String bad :
        List.of(
            "{\"name\":\"Bad Name\",\"scopes\":[\"runs:read\"],\"expiresInDays\":7}",
            "{\"name\":\"bob\",\"scopes\":[\"runs:delete\"],\"expiresInDays\":7}",
            "{\"name\":\"bob\",\"scopes\":[],\"expiresInDays\":7}",
            "{\"name\":\"bob\",\"scopes\":[\"runs:read\"],\"expiresInDays\":0}",
            "{\"name\":\"bob\",\"scopes\":[\"runs:read\"],\"expiresInDays\":366}",
            "{\"name\":\"bob\",\"scopes\":[\"runs:read\"]}",
            "{\"name\":\"bob\",\"scopes\":[\"runs:read\"],\"expiresInDays\":7,\"secret\":\"x\"}")) {
      var response = send("POST", "/api/v1/tokens", bad);
      assertThat(response.statusCode()).as(bad + " -> " + response.body()).isEqualTo(400);
    }
    for (String reserved : List.of("ci", "ui", "admin", "local", "system")) {
      var response =
          send(
              "POST",
              "/api/v1/tokens",
              "{\"name\":\"" + reserved + "\",\"scopes\":[\"runs:read\"],\"expiresInDays\":7}");
      assertThat(response.statusCode()).as(response.body()).isEqualTo(409);
      assertThat(response.body()).contains("token-conflict");
    }
    newToken("bob", "[\"runs:read\"]");
    var again =
        send(
            "POST",
            "/api/v1/tokens",
            "{\"name\":\"bob\",\"scopes\":[\"admin\"],\"expiresInDays\":7}");
    assertThat(again.statusCode()).isEqualTo(409);
    String adminId =
        jdbc.sql("SELECT id::text FROM api_tokens WHERE name = 'admin'")
            .query(String.class)
            .single();
    assertThat(send("DELETE", "/api/v1/tokens/" + adminId, null).statusCode()).isEqualTo(409);
    assertThat(send("DELETE", "/api/v1/tokens/" + UUID.randomUUID(), null).statusCode())
        .isEqualTo(404);
  }

  @Test
  void fr2RunCreationIsRateLimitedPerTokenWithRetryAfter() {
    jdbc.sql("DELETE FROM api_tokens WHERE kind = 'PERSONAL'").update();
    String first = newToken("rate-a", "[\"runs:write\"]");
    String second = newToken("rate-b", "[\"runs:write\"]");
    for (int i = 0; i < 3; i++) {
      assertThat(call("POST", RUNS, runBody(), first).statusCode()).isEqualTo(202);
    }
    var limited = call("POST", RUNS, runBody(), first);
    assertThat(limited.statusCode()).as(limited.body()).isEqualTo(429);
    assertThat(limited.body()).contains("rate-limited");
    long retryAfter = Long.parseLong(limited.headers().firstValue("Retry-After").orElseThrow());
    assertThat(retryAfter).isBetween(1L, 60L);
    // Buckets are per token: another token is unaffected, and reads are never limited.
    assertThat(call("POST", RUNS, runBody(), second).statusCode()).isEqualTo(202);
    assertThat(count("SELECT count(*) FROM runs")).isEqualTo(4);
  }

  @Test
  void fr2QuarantineChangesAreRateLimited() {
    jdbc.sql("DELETE FROM api_tokens WHERE kind = 'PERSONAL'").update();
    String triage = newToken("rate-q", "[\"quarantine:write\"]");
    String path = "/api/v1/quarantines/" + UUID.randomUUID();
    assertThat(call("DELETE", path, null, triage).statusCode()).isEqualTo(404);
    assertThat(call("DELETE", path, null, triage).statusCode()).isEqualTo(404);
    var limited = call("DELETE", path, null, triage);
    assertThat(limited.statusCode()).as(limited.body()).isEqualTo(429);
    assertThat(limited.headers().firstValue("Retry-After")).isPresent();
  }

  @Test
  void fr2CorsAllowsOnlyTheDashboardsOrigin() throws Exception {
    HttpResponse<String> allowed = preflight("http://127.0.0.1:3000");
    assertThat(allowed.statusCode()).isEqualTo(200);
    assertThat(allowed.headers().firstValue("Access-Control-Allow-Origin"))
        .contains("http://127.0.0.1:3000");
    assertThat(allowed.headers().firstValue("Access-Control-Allow-Credentials")).isEmpty();

    HttpResponse<String> foreign = preflight("https://evil.example");
    assertThat(foreign.statusCode()).isEqualTo(403);
    assertThat(foreign.headers().firstValue("Access-Control-Allow-Origin")).isEmpty();

    // A simple cross-site GET still needs a token, and gets no CORS grant to read the answer.
    var crossSite =
        http.send(
            HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + publicPort + "/api/v1/runs"))
                .header("Origin", "https://evil.example")
                .build(),
            HttpResponse.BodyHandlers.ofString());
    assertThat(crossSite.statusCode()).isEqualTo(403);
    assertThat(crossSite.headers().firstValue("Access-Control-Allow-Origin")).isEmpty();
  }

  private HttpResponse<String> preflight(String origin) throws Exception {
    return http.send(
        HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + publicPort + RUNS))
            .method("OPTIONS", HttpRequest.BodyPublishers.noBody())
            .header("Origin", origin)
            .header("Access-Control-Request-Method", "POST")
            .header("Access-Control-Request-Headers", "authorization,content-type")
            .build(),
        HttpResponse.BodyHandlers.ofString());
  }
}

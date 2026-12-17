package dev.testgrid.api.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import dev.testgrid.api.project.LocalProject;
import dev.testgrid.api.support.TestTokens;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/** Shared steps of the PRD-15 API tests: a failure group with artifacts, tokens, calls. */
abstract class ExplainerTestSupport extends WorkerApiTestBase {

  static final String SETTINGS = "/api/v1/projects/" + LocalProject.ID + "/explainer";
  static final String BEARER_IN_MESSAGE = "abcdefghijklmnopqrstuvwxyz0123";
  static final String JWT_IN_LOG =
      "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ0ZXN0LW9ubHkifQ.c2lnbmF0dXJlLXRlc3Qtb25seQ";

  /** The core tables whose content AI-001 says an explanation never changes. */
  static final List<String> CORE_TABLES =
      List.of(
          "runs",
          "run_targets",
          "attempts",
          "case_results",
          "run_events",
          "failure_fingerprints",
          "case_health",
          "quality_evaluations",
          "quality_policies",
          "quarantines",
          "audit_events",
          "artifacts");

  record Group(UUID id, List<Claim> claims, Map<String, String> artifactIds) {}

  static String failedCase(String message) {
    return "{\"caseKey\":\"cart-total\",\"status\":\"FAILED\",\"durationMs\":900,\"retryCount\":0,"
        + "\"errorClass\":\"ASSERTION\",\"errorMessage\":\""
        + message
        + "\",\"errorFrames\":[\"suites/checkout-smoke.spec.ts:<anonymous>\"]}";
  }

  static String defect(String received) {
    return "Error: expect(locator).toHaveText(expected) failed\\n\\nLocator:  getByTestId('cart-total')"
        + "\\nExpected: \\\"$80.99\\\"\\nReceived: \\\""
        + received
        + "\\\"\\nTimeout:  5000ms\\nAuthorization: Bearer "
        + BEARER_IN_MESSAGE;
  }

  /**
   * Two PRODUCT_DEFECT runs whose cart-total fails the same way (the rule makes that
   * PRODUCT_SUSPECTED), each attempt with a screenshot, a trace and a log. {@code log} is the log's
   * text; the first run's quality is evaluated.
   */
  Group productDefect(String log) {
    Map<String, String> artifactIds = new java.util.LinkedHashMap<>();
    List<Claim> claims = new java.util.ArrayList<>();
    for (String received : List.of("$82.99", "$83.49")) {
      createRun("checkout-smoke", "PRODUCT_DEFECT", "chromium");
      Claim claim = claim("chromium");
      assertThat(start(claim).statusCode()).isEqualTo(200);
      artifactIds.put(
          "screenshot-" + received, upload(claim, "kind=SCREENSHOT&caseKey=cart-total", png()));
      artifactIds.put("trace-" + received, upload(claim, "kind=TRACE&caseKey=cart-total", zip()));
      artifactIds.put(
          "log-" + received, upload(claim, "kind=LOG", log.getBytes(StandardCharsets.UTF_8)));
      var done =
          complete(
              claim,
              "k-" + UUID.randomUUID(),
              "COMPLETED_WITH_RESULTS",
              checkoutResults(Map.of("cart-total", failedCase(defect(received)))));
      assertThat(done.statusCode()).as(done.body()).isEqualTo(200);
      claims.add(claim);
    }
    UUID group =
        jdbc.sql(
                "SELECT fingerprint_id FROM case_results WHERE attempt_id = :a"
                    + " AND case_key = 'cart-total'")
            .param("a", UUID.fromString(claims.getFirst().attemptId()))
            .query(UUID.class)
            .single();
    return new Group(group, claims, artifactIds);
  }

  String upload(Claim claim, String query, byte[] content) {
    try {
      HttpResponse<String> response =
          http.send(
              HttpRequest.newBuilder(
                      URI.create(
                          "http://127.0.0.1:"
                              + internalPort()
                              + "/internal/v1/attempts/"
                              + claim.attemptId()
                              + "/artifacts?"
                              + query))
                  .header("Authorization", "Bearer " + TOKEN)
                  .header(ArtifactUploadController.LEASE_HEADER, claim.token())
                  .header(
                      "Content-Type",
                      "multipart/form-data; boundary=" + ArtifactUploadTest.BOUNDARY)
                  .POST(
                      HttpRequest.BodyPublishers.ofByteArray(ArtifactUploadTest.multipart(content)))
                  .build(),
              HttpResponse.BodyHandlers.ofString());
      assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
      return JsonPath.read(response.body(), "$.id");
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  static byte[] png() {
    return VisualApiTest.baselinePage();
  }

  static byte[] zip() {
    byte[] bytes = new byte[64];
    bytes[0] = 'P';
    bytes[1] = 'K';
    bytes[2] = 3;
    bytes[3] = 4;
    return bytes;
  }

  HttpResponse<String> call(String method, String path, String body, String token) {
    try {
      var builder =
          HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + publicPort + path))
              .header("Content-Type", "application/json")
              .header("Authorization", token == null ? TestTokens.BEARER_ADMIN : "Bearer " + token)
              .method(
                  method,
                  body == null
                      ? HttpRequest.BodyPublishers.noBody()
                      : HttpRequest.BodyPublishers.ofString(body));
      return http.send(builder.build(), HttpResponse.BodyHandlers.ofString());
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  String newToken(String name, String scopes) {
    jdbc.sql("DELETE FROM api_tokens WHERE name = :n").param("n", name).update();
    var created =
        call(
            "POST",
            "/api/v1/tokens",
            "{\"name\":\"" + name + "\",\"scopes\":" + scopes + ",\"expiresInDays\":7}",
            null);
    assertThat(created.statusCode()).as(created.body()).isEqualTo(201);
    return JsonPath.read(created.body(), "$.secret");
  }

  void enable() {
    var r = call("PUT", SETTINGS, "{\"enabled\":true,\"reason\":\"test opt-in\"}", null);
    assertThat(r.statusCode()).as(r.body()).isEqualTo(200);
  }

  HttpResponse<String> explain(UUID group, String token) {
    return call("POST", "/api/v1/failure-groups/" + group + "/explanations", null, token);
  }

  /** Each run's quality evaluation (computed and stored by the first GET, then read back). */
  List<String> qualities(Group group) {
    return group.claims().stream()
        .map(c -> call("GET", "/api/v1/runs/" + c.runId() + "/quality", null, null).body())
        .toList();
  }

  /** One md5 per core table over every row's text: equal before and after means untouched. */
  Map<String, String> digests() {
    Map<String, String> out = new java.util.TreeMap<>();
    for (String table : CORE_TABLES) {
      out.put(
          table,
          jdbc.sql(
                  "SELECT coalesce(md5(string_agg(t::text, '|' ORDER BY t::text)), 'empty') FROM "
                      + table
                      + " t")
              .query(String.class)
              .single());
    }
    return out;
  }
}

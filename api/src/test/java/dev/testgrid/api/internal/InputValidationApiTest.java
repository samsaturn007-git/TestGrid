package dev.testgrid.api.internal;

import static org.assertj.core.api.Assertions.assertThat;

import dev.testgrid.api.project.LocalProject;
import dev.testgrid.api.support.TestTokens;
import java.net.URI;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * PRD-12 AC-2 / FR-2: the validation audit, through the real public port. Every write endpoint
 * rejects unknown fields (so no client can smuggle a URL, Playwright flag or script into a
 * request), URL-, path- and code-like values where only a key or an enum is allowed, path
 * traversal, oversized bodies and a wrong content type: always 4xx, never 2xx or 5xx, and the
 * problem never echoes the offending value back (ADR-003). The caller is the test admin token, so
 * none of these is an authorisation failure.
 */
class InputValidationApiTest extends WorkerApiTestBase {

  private static final String PROJECT = "/api/v1/projects/" + LocalProject.ID;
  private static final Set<Integer> REJECTED = Set.of(400, 404, 422);

  private static String key() {
    return UUID.randomUUID().toString();
  }

  private HttpResponse<String> get(String path) {
    return get(publicPort, path);
  }

  private HttpResponse<String> sendAs(String method, String path, String body, String type) {
    try {
      return http.send(
          HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + publicPort + path))
              .header("Content-Type", type)
              .header("Authorization", TestTokens.BEARER_ADMIN)
              .method(method, HttpRequest.BodyPublishers.ofString(body))
              .build(),
          HttpResponse.BodyHandlers.ofString());
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }

  private void rejected(String method, String path, String body, Set<Integer> allowed) {
    HttpResponse<String> response = send(method, path, body);
    assertThat(response.statusCode())
        .as("%s %s %s -> %s", method, path, body, response.body())
        .isIn(allowed);
    assertThat(response.body())
        .as("the problem must not echo the input")
        .doesNotContain("evil.example")
        .doesNotContain("<script>")
        .doesNotContain("child_process");
  }

  private void rejected(String method, String path, String body) {
    rejected(method, path, body, REJECTED);
  }

  @Test
  void sec002UnknownFieldsAreRefusedOnEveryWriteEndpoint() {
    String id = UUID.randomUUID().toString();
    rejected(
        "POST",
        PROJECT + "/runs",
        "{\"suiteKey\":\"checkout-smoke\",\"targets\":[{\"executor\":\"LOCAL\",\"engine\":"
            + "\"chromium\"}],\"trigger\":\"MANUAL\",\"idempotencyKey\":\""
            + key()
            + "\",\"baseUrl\":\"https://evil.example\"}",
        Set.of(400));
    rejected(
        "POST",
        PROJECT + "/runs",
        "{\"suiteKey\":\"checkout-smoke\",\"targets\":[{\"executor\":\"LOCAL\",\"engine\":"
            + "\"chromium\",\"playwrightArgs\":[\"--headed\"]}],\"trigger\":\"MANUAL\","
            + "\"idempotencyKey\":\""
            + key()
            + "\"}",
        Set.of(400));
    rejected(
        "POST",
        "/api/v1/runs/" + id + "/rerun",
        "{\"scope\":\"ALL\",\"idempotencyKey\":\"" + key() + "\",\"script\":\"x\"}",
        Set.of(400));
    rejected(
        "PUT",
        "/api/v1/failure-groups/" + id + "/override",
        "{\"category\":\"PRODUCT_DEFECT\",\"reason\":\"r\",\"url\":\"https://evil.example\"}",
        Set.of(400));
    rejected(
        "PUT",
        PROJECT + "/quality-policy",
        "{\"reason\":\"r\",\"policy\":{},\"hook\":\"https://evil.example\"}",
        Set.of(400));
    rejected(
        "POST",
        PROJECT + "/quarantines",
        "{\"caseKey\":\"checkout-happy-path\",\"reason\":\"r\",\"expiresAt\":\"2099-01-01T00:00:00Z\","
            + "\"callback\":\"https://evil.example\"}",
        Set.of(400));
    rejected(
        "PUT",
        "/api/v1/scheduler",
        "{\"policy\":\"FIFO\",\"agingWeight\":1,\"globalMaxSessions\":2,\"reason\":\"r\","
            + "\"command\":\"rm -rf /\"}",
        Set.of(400));
    rejected(
        "POST",
        "/api/v1/tokens",
        "{\"name\":\"x\",\"scopes\":[\"runs:read\"],\"expiresInDays\":1,\"secret\":\"mine\"}",
        Set.of(400));
  }

  @Test
  void sec002UrlPathAndCodeLikeValuesAreRefusedWhereOnlyAKeyOrEnumIsAllowed() {
    for (String suiteKey :
        new String[] {
          "https://evil.example/suite",
          "../../etc/passwd",
          "require('child_process').exec('id')",
          "<script>alert(1)</script>",
          "checkout-smoke --grep .*"
        }) {
      rejected(
          "POST",
          PROJECT + "/runs",
          "{\"suiteKey\":\""
              + suiteKey.replace("\\", "\\\\").replace("\"", "\\\"")
              + "\",\"targets\":[{\"executor\":\"LOCAL\",\"engine\":\"chromium\"}],"
              + "\"trigger\":\"MANUAL\",\"idempotencyKey\":\""
              + key()
              + "\"}");
    }
    // An engine or executor outside the enums.
    rejected(
        "POST",
        PROJECT + "/runs",
        "{\"suiteKey\":\"checkout-smoke\",\"targets\":[{\"executor\":\"LOCAL\",\"engine\":"
            + "\"https://evil.example\"}],\"trigger\":\"MANUAL\",\"idempotencyKey\":\""
            + key()
            + "\"}");
    rejected(
        "POST",
        PROJECT + "/runs",
        "{\"suiteKey\":\"checkout-smoke\",\"targets\":[{\"executor\":\"SHELL\",\"engine\":"
            + "\"chromium\"}],\"trigger\":\"MANUAL\",\"idempotencyKey\":\""
            + key()
            + "\"}");
    // Case keys and token names are keys, not paths or markup.
    rejected(
        "POST",
        PROJECT + "/quarantines",
        "{\"caseKey\":\"../../etc/passwd\",\"reason\":\"r\",\"expiresAt\":\"2099-01-01T00:00:00Z\"}");
    rejected(
        "POST",
        PROJECT + "/quarantines",
        "{\"caseKey\":\"<script>\",\"reason\":\"r\",\"expiresAt\":\"2099-01-01T00:00:00Z\"}");
    rejected(
        "POST",
        "/api/v1/tokens",
        "{\"name\":\"../admin\",\"scopes\":[\"runs:read\"],\"expiresInDays\":1}");
    rejected(
        "POST",
        "/api/v1/tokens",
        "{\"name\":\"t\",\"scopes\":[\"runs:read\"],\"expiresInDays\":36500}");
    rejected(
        "PUT",
        "/api/v1/scheduler",
        "{\"policy\":\"require('child_process')\",\"agingWeight\":1,\"globalMaxSessions\":2,"
            + "\"reason\":\"r\"}");
  }

  @Test
  void sec002PathTraversalAndMalformedIdsAreRefusedNotServed() {
    for (String path :
        new String[] {
          "/api/v1/runs/..%2f..%2fetc%2fpasswd",
          "/api/v1/runs/%2e%2e/%2e%2e/etc/passwd",
          "/api/v1/artifacts/..%2f..%2fetc%2fpasswd/content",
          "/api/v1/artifacts/%2e%2e%2f%2e%2e%2fetc%2fpasswd",
          "/api/v1/runs/not-a-uuid",
          "/api/v1/runs/;jsessionid=x",
          "/api/v1/runs/%00"
        }) {
      HttpResponse<String> response = get(path);
      assertThat(response.statusCode()).as("GET %s -> %s", path, response.body()).isIn(400, 404);
      assertThat(response.body()).doesNotContain("root:");
    }
  }

  @Test
  void sec002OversizedBodiesAndWrongContentTypesAreRefused() {
    // The 64 KB body limit (PRD-02, RequestBodyLimitFilter) answers 400 validation-failed: "too
    // long" in contracts §6. 413 artifact-too-large is for artifact uploads.
    String huge = "x".repeat(70 * 1024);
    HttpResponse<String> tooBig =
        send(
            "POST",
            PROJECT + "/quarantines",
            "{\"caseKey\":\"checkout-happy-path\",\"reason\":\""
                + huge
                + "\",\"expiresAt\":\"2099-01-01T00:00:00Z\"}");
    assertThat(tooBig.statusCode()).isEqualTo(400);
    assertThat(tooBig.body()).contains("validation-failed").contains("exceeds 64 KB");
    assertThat(tooBig.body().length()).isLessThan(2_000);
    HttpResponse<String> wrongType = sendAs("POST", PROJECT + "/runs", "suiteKey=x", "text/plain");
    assertThat(wrongType.statusCode()).as(wrongType.body()).isEqualTo(415);
  }
}

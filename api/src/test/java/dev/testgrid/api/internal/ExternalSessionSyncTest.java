package dev.testgrid.api.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import dev.testgrid.api.cloud.ExternalSessionSync;
import dev.testgrid.api.project.LocalProject;
import dev.testgrid.api.support.BrowserStackMock;
import dev.testgrid.api.support.BrowserStackMock.Scenario;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;

/**
 * PRD-09 FR-5, FR-6, AC-3 end to end, against the loopback BrowserStack mock: a cloud attempt
 * records its session, ends, and the metadata sync reads, verifies and stores it; {@code GET
 * /runs/{id}/external-sessions} shows it. The loop is off; each test runs one pass by hand.
 */
@TestPropertySource(
    properties = {
      "testgrid.browserstack.enabled=true",
      "testgrid.browserstack.username=test-only-user",
      "testgrid.browserstack.access-key=test-only-access-key-0123456789",
      "testgrid.browserstack.sync.loop-enabled=false"
    })
class ExternalSessionSyncTest extends WorkerApiTestBase {

  private static final String BUILD = "b0".repeat(20);
  private static final String SESSION = "5e551001" + "0".repeat(32);
  private static final BrowserStackMock MOCK =
      new BrowserStackMock("test-only-user", "test-only-access-key-0123456789");

  @DynamicPropertySource
  static void mockUrl(DynamicPropertyRegistry registry) {
    registry.add("testgrid.browserstack.sync.api-url", MOCK::url);
  }

  @AfterAll
  static void stopMock() {
    MOCK.close();
  }

  @Autowired ExternalSessionSync sync;

  @BeforeEach
  void resetMock() {
    MOCK.reset();
  }

  private record CloudAttempt(String runId, Claim claim) {}

  /** A cloud run whose target is claimed, started and has recorded {@link #SESSION}. */
  private CloudAttempt cloudAttempt() {
    var created =
        post(
            publicPort,
            "/api/v1/projects/" + LocalProject.ID + "/runs",
            "{\"suiteKey\":\"checkout-smoke\",\"targets\":[{\"executor\":\"BROWSERSTACK\","
                + "\"profileKey\":\"bs-win11-chrome-latest\"}],\"trigger\":\"MANUAL\","
                + "\"idempotencyKey\":\""
                + UUID.randomUUID()
                + "\"}",
            null);
    assertThat(created.statusCode()).as(created.body()).isEqualTo(202);
    String runId = JsonPath.read(created.body(), "$.id");
    var claimed = claimResponse("w-cloud", "chromium");
    assertThat(claimed.statusCode()).as(claimed.body()).isEqualTo(200);
    Claim claim =
        new Claim(
            JsonPath.read(claimed.body(), "$.attemptId"),
            JsonPath.read(claimed.body(), "$.leaseToken"),
            JsonPath.read(claimed.body(), "$.targetId"),
            runId,
            claimed.body());
    assertThat(start(claim).statusCode()).isEqualTo(200);
    var recorded =
        internalPost(
            "/internal/v1/attempts/" + claim.attemptId() + "/external-session",
            "{\"leaseToken\":\""
                + claim.token()
                + "\",\"provider\":\"BROWSERSTACK\",\"buildId\":\""
                + BUILD
                + "\",\"sessionId\":\""
                + SESSION
                + "\"}");
    assertThat(recorded.statusCode()).as(recorded.body()).isEqualTo(201);
    return new CloudAttempt(runId, claim);
  }

  private void finish(Claim claim) {
    var done =
        complete(
            claim, "k-" + claim.attemptId(), "COMPLETED_WITH_RESULTS", checkoutResults(Map.of()));
    assertThat(done.statusCode()).as(done.body()).isEqualTo(200);
  }

  private String sessions(String runId) {
    var response = get(publicPort, "/api/v1/runs/" + runId + "/external-sessions");
    assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
    return response.body();
  }

  @Test
  void aFinishedAttemptsSessionIsReadVerifiedAndLinked() throws Exception {
    CloudAttempt attempt = cloudAttempt();
    // While the attempt runs, the sync leaves it alone and the session shows RUNNING.
    assertThat(sync.syncOnce().read()).isZero();
    assertThat(MOCK.requests()).isEmpty();
    String running = sessions(attempt.runId());
    assertThat((String) JsonPath.read(running, "$.sessions[0].status")).isEqualTo("RUNNING");
    assertThat((Object) JsonPath.read(running, "$.sessions[0].remoteStatus")).isNull();

    finish(attempt.claim());
    MOCK.buildName("testgrid-" + attempt.runId());
    var pass = sync.syncOnce();
    assertThat(pass.read()).isEqualTo(1);
    assertThat(pass.verified()).isEqualTo(1);

    String body = sessions(attempt.runId());
    assertThat((String) JsonPath.read(body, "$.runId")).isEqualTo(attempt.runId());
    assertThat((String) JsonPath.read(body, "$.sessions[0].targetKey"))
        .isEqualTo("browserstack:bs-win11-chrome-latest:0");
    assertThat((String) JsonPath.read(body, "$.sessions[0].profileKey"))
        .isEqualTo("bs-win11-chrome-latest");
    assertThat((String) JsonPath.read(body, "$.sessions[0].provider")).isEqualTo("BROWSERSTACK");
    assertThat((String) JsonPath.read(body, "$.sessions[0].sessionId")).isEqualTo(SESSION);
    assertThat((String) JsonPath.read(body, "$.sessions[0].remoteStatus")).isEqualTo("done");
    assertThat((String) JsonPath.read(body, "$.sessions[0].status")).isEqualTo("PASSED");
    assertThat((Boolean) JsonPath.read(body, "$.sessions[0].verified")).isTrue();
    assertThat((String) JsonPath.read(body, "$.sessions[0].dashboardUrl"))
        .isEqualTo("https://automate.browserstack.com/builds/" + BUILD + "/sessions/" + SESSION);
    assertThat(body).doesNotContain("auth_token").doesNotContain("test-only-access-key");

    // Read once: a done session is not fetched again.
    int calls = MOCK.requests().size();
    assertThat(sync.syncOnce().read()).isZero();
    assertThat(MOCK.requests()).hasSize(calls);
  }

  @Test
  void aSessionInSomeoneElsesBuildIsStoredUnverifiedWithoutALink() throws Exception {
    CloudAttempt attempt = cloudAttempt();
    finish(attempt.claim());
    MOCK.buildName("someone-elses-build");
    var pass = sync.syncOnce();
    assertThat(pass.read()).isEqualTo(1);
    assertThat(pass.verified()).isZero();
    String body = sessions(attempt.runId());
    assertThat((Boolean) JsonPath.read(body, "$.sessions[0].verified")).isFalse();
    assertThat((Object) JsonPath.read(body, "$.sessions[0].dashboardUrl")).isNull();
    assertThat((String) JsonPath.read(body, "$.sessions[0].remoteStatus")).isEqualTo("done");
  }

  @Test
  void wrongCredentialsStopThePassAndLeaveTheSessionDue() throws Exception {
    CloudAttempt attempt = cloudAttempt();
    finish(attempt.claim());
    MOCK.scenario(Scenario.UNAUTHORIZED, 0);
    var pass = sync.syncOnce();
    assertThat(pass.stoppedBecause()).isEqualTo("CONFIG");
    assertThat(MOCK.requests()).hasSize(1);
    assertThat(count("SELECT count(*) FROM external_sessions WHERE fetched_at IS NULL"))
        .isEqualTo(1);
    // Once the credentials work again, the next pass reads it.
    MOCK.reset();
    MOCK.buildName("testgrid-" + attempt.runId());
    assertThat(sync.syncOnce().verified()).isEqualTo(1);
  }

  @Test
  void anUnknownSessionIsGivenUpOnce() throws Exception {
    CloudAttempt attempt = cloudAttempt();
    finish(attempt.claim());
    MOCK.scenario(Scenario.NOT_FOUND, 0);
    assertThat(sync.syncOnce().gaveUp()).isEqualTo(1);
    String body = sessions(attempt.runId());
    assertThat((Object) JsonPath.read(body, "$.sessions[0].remoteStatus")).isNull();
    assertThat((Object) JsonPath.read(body, "$.sessions[0].fetchedAt")).isNotNull();
    assertThat((Boolean) JsonPath.read(body, "$.sessions[0].verified")).isFalse();
    MOCK.reset();
    assertThat(sync.syncOnce().read()).isZero();
    assertThat(MOCK.requests()).isEmpty();
  }

  @Test
  void anAttemptWithoutResultsIsNeverPassedWhateverBrowserStackSays() throws Exception {
    CloudAttempt attempt = cloudAttempt();
    var done =
        complete(
            attempt.claim().attemptId(),
            attempt.claim().token(),
            "k-infra",
            "INFRA_ERROR",
            "[]",
            "{\"errorClass\":\"BROWSER_LAUNCH\",\"message\":\"the remote browser never started\"}");
    assertThat(done.statusCode()).as(done.body()).isEqualTo(200);
    MOCK.buildName("testgrid-" + attempt.runId());
    sync.syncOnce();
    String body = sessions(attempt.runId());
    // The fixture says "done"; without results the session still means INFRA_ERROR.
    assertThat((String) JsonPath.read(body, "$.sessions[0].remoteStatus")).isEqualTo("done");
    assertThat((String) JsonPath.read(body, "$.sessions[0].status")).isEqualTo("INFRA_ERROR");
  }

  @Test
  void aRunWithoutCloudTargetsHasNoSessions() {
    String runId = createRun("checkout-smoke", "PASS", "chromium");
    assertThat((List<?>) JsonPath.read(sessions(runId), "$.sessions")).isEmpty();
    var missing = get(publicPort, "/api/v1/runs/" + UUID.randomUUID() + "/external-sessions");
    assertThat(missing.statusCode()).isEqualTo(404);
  }
}

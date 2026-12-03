package dev.testgrid.api.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import dev.testgrid.api.dispatch.Topology;
import dev.testgrid.api.domain.Engine;
import dev.testgrid.api.domain.Executor;
import dev.testgrid.api.project.LocalProject;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;

/**
 * PRD-09 FR-3, FR-4 (ADR-006, CONFLICT_REGISTER N45) with BrowserStack enabled and fake
 * credentials: cloud targets are accepted by profile, routed to their own queue, carry the daily
 * budget in the claim, and record their external sessions under the lease. No cloud is contacted.
 */
@TestPropertySource(
    properties = {
      "testgrid.browserstack.enabled=true",
      "testgrid.browserstack.username=test-only-user",
      "testgrid.browserstack.access-key=test-only-access-key-0123456789",
      "testgrid.browserstack.max-sessions-per-run=1",
      "testgrid.browserstack.max-sessions-per-day=4",
      // Fake credentials: never let the metadata sync reach the real host.
      "testgrid.browserstack.sync.loop-enabled=false"
    })
class CloudLaunchApiTest extends WorkerApiTestBase {

  private static final String RUNS = "/api/v1/projects/" + LocalProject.ID + "/runs";
  private static final String BUILD = "b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0";
  private static final String SESSION = "5e551001" + "0".repeat(32);

  private static String run(String targets) {
    return "{\"suiteKey\":\"checkout-smoke\",\"targets\":"
        + targets
        + ",\"trigger\":\"MANUAL\",\"idempotencyKey\":\""
        + UUID.randomUUID()
        + "\"}";
  }

  private String cloudRun() {
    var response =
        post(
            publicPort,
            RUNS,
            run(
                "[{\"executor\":\"LOCAL\",\"engine\":\"firefox\"},"
                    + "{\"executor\":\"BROWSERSTACK\",\"profileKey\":\"bs-win11-chrome-latest\"}]"),
            null);
    assertThat(response.statusCode()).as(response.body()).isEqualTo(202);
    return JsonPath.read(response.body(), "$.id");
  }

  @Test
  void capabilitiesSayAvailableWithoutAnyCredential() {
    String body = get(publicPort, "/api/v1/capabilities").body();
    assertThat((Boolean) JsonPath.read(body, "$.browserstack.available")).isTrue();
    assertThat((Object) JsonPath.read(body, "$.browserstack.reason")).isNull();
    assertThat(body).doesNotContain("test-only-access-key").doesNotContain("test-only-user");
  }

  @Test
  void aCloudTargetIsNamedByItsProfileAndLaunchesOnItsEngine() {
    String runId = cloudRun();
    String body = get(publicPort, "/api/v1/runs/" + runId).body();
    assertThat((List<String>) JsonPath.read(body, "$.targets[*].targetKey"))
        .containsExactly("browserstack:bs-win11-chrome-latest:0", "local:firefox:0");
    assertThat((List<String>) JsonPath.read(body, "$.targets[*].executor"))
        .containsExactly("BROWSERSTACK", "LOCAL");
    assertThat((List<String>) JsonPath.read(body, "$.targets[*].engine"))
        .containsExactly("chromium", "firefox");
    assertThat((List<Object>) JsonPath.read(body, "$.targets[*].profileKey"))
        .containsExactly("bs-win11-chrome-latest", null);
  }

  @Test
  void thePerRunBudgetIsCheckedAtCreation() {
    var response =
        post(
            publicPort,
            RUNS,
            run(
                "[{\"executor\":\"BROWSERSTACK\",\"profileKey\":\"bs-win11-chrome-latest\"},"
                    + "{\"executor\":\"BROWSERSTACK\",\"profileKey\":\"bs-mac-safari-latest\"}]"),
            null);
    assertThat(response.statusCode()).as(response.body()).isEqualTo(422);
    assertThat(response.body())
        .contains("executor-unavailable")
        .contains("per-run budget is 1")
        .contains("BROWSERSTACK_MAX_SESSIONS_PER_RUN");
    assertThat(count("SELECT count(*) FROM runs")).isZero();
  }

  @Test
  void cloudTargetsRouteToTheirOwnQueue() {
    assertThat(Topology.routingKey(Executor.BROWSERSTACK, Engine.CHROMIUM))
        .isEqualTo(Topology.BROWSERSTACK_ROUTING_KEY);
    assertThat(Topology.routingKey(Executor.LOCAL, Engine.CHROMIUM)).isEqualTo("engine.chromium");
    assertThat(Topology.BROWSERSTACK_QUEUE).isEqualTo("tg.targets.browserstack");
  }

  /**
   * Dispatches and claims the run's cloud target by hand, as the broker would for a cloud worker.
   */
  private Claim claimCloud(String runId) {
    UUID targetId =
        jdbc.sql(
                "UPDATE run_targets SET dispatched_at = now(),"
                    + " dispatch_generation = dispatch_generation + 1"
                    + " WHERE run_id = CAST(:r AS uuid) AND executor = 'BROWSERSTACK'"
                    + " RETURNING id")
            .param("r", runId)
            .query(UUID.class)
            .single();
    int generation =
        jdbc.sql("SELECT dispatch_generation FROM run_targets WHERE id = :t")
            .param("t", targetId)
            .query(Integer.class)
            .single();
    var response = claimTarget("w-cloud", targetId, generation);
    assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
    return new Claim(
        JsonPath.read(response.body(), "$.attemptId"),
        JsonPath.read(response.body(), "$.leaseToken"),
        targetId.toString(),
        runId,
        response.body());
  }

  @Test
  void theClaimCarriesTheProfileAndTodaysBudget() {
    Claim first = claimCloud(cloudRun());
    assertThat((String) JsonPath.read(first.body(), "$.executor")).isEqualTo("BROWSERSTACK");
    assertThat((String) JsonPath.read(first.body(), "$.profileKey"))
        .isEqualTo("bs-win11-chrome-latest");
    assertThat((String) JsonPath.read(first.body(), "$.engine")).isEqualTo("chromium");
    assertThat((Integer) JsonPath.read(first.body(), "$.cloudBudget.sessionsToday")).isEqualTo(1);
    assertThat((Integer) JsonPath.read(first.body(), "$.cloudBudget.maxPerDay")).isEqualTo(4);
    Claim second = claimCloud(cloudRun());
    assertThat((Integer) JsonPath.read(second.body(), "$.cloudBudget.sessionsToday")).isEqualTo(2);
    // A local target's claim has no budget.
    var local = claimResponse("w-local", "firefox");
    assertThat((Object) JsonPath.read(local.body(), "$.cloudBudget")).isNull();
  }

  private String session(String token, String provider, String build, String sessionId) {
    return "{\"leaseToken\":\""
        + token
        + "\",\"provider\":\""
        + provider
        + "\",\"buildId\":\""
        + build
        + "\",\"sessionId\":\""
        + sessionId
        + "\"}";
  }

  @Test
  void anExternalSessionIsRecordedOnceUnderTheLease() {
    Claim claim = claimCloud(cloudRun());
    start(claim);
    String path = "/internal/v1/attempts/" + claim.attemptId() + "/external-session";
    var created = internalPost(path, session(claim.token(), "BROWSERSTACK", BUILD, SESSION));
    assertThat(created.statusCode()).as(created.body()).isEqualTo(201);
    var replay = internalPost(path, session(claim.token(), "BROWSERSTACK", BUILD, SESSION));
    assertThat(replay.statusCode()).isEqualTo(200);
    assertThat((String) JsonPath.read(replay.body(), "$.id"))
        .isEqualTo(JsonPath.read(created.body(), "$.id"));
    assertThat(count("SELECT count(*) FROM external_sessions")).isEqualTo(1);

    String wrongToken = "B".repeat(43);
    assertThat(internalPost(path, session(wrongToken, "BROWSERSTACK", BUILD, SESSION)).statusCode())
        .isEqualTo(410);
    for (String bad : List.of("../../etc", "ABCDEF", BUILD + "0")) {
      assertThat(
              internalPost(path, session(claim.token(), "BROWSERSTACK", bad, SESSION)).statusCode())
          .as(bad)
          .isEqualTo(400);
    }
    assertThat(internalPost(path, session(claim.token(), "LOCAL", BUILD, SESSION)).statusCode())
        .isEqualTo(422);
  }

  @Test
  void aLocalAttemptHasNoExternalSessions() {
    createRun("checkout-smoke", "PASS", "chromium");
    Claim claim = claim("chromium");
    start(claim);
    var response =
        internalPost(
            "/internal/v1/attempts/" + claim.attemptId() + "/external-session",
            session(claim.token(), "BROWSERSTACK", BUILD, SESSION));
    assertThat(response.statusCode()).as(response.body()).isEqualTo(422);
    assertThat(count("SELECT count(*) FROM external_sessions")).isZero();
  }
}

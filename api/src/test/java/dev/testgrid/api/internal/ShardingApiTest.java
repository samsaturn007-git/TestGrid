package dev.testgrid.api.internal;

import static org.assertj.core.api.Assertions.assertThat;

import com.jayway.jsonpath.JsonPath;
import dev.testgrid.api.project.LocalProject;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * PRD-11 FR-3 / FR-4 / T4 through the real API: sharded runs write one target per shard with its
 * case assignment, the claim carries the shard and exactly its cases, a completion must report
 * exactly those, and FAILED_CASES reruns only what didn't pass (SHD-001 at the API level).
 */
class ShardingApiTest extends WorkerApiTestBase {

  private static final List<String> CATALOG =
      List.of(
          "catalog-count",
          "catalog-order",
          "catalog-prices",
          "catalog-links",
          "product-detail-lamp",
          "product-detail-bottle",
          "product-not-found",
          "route-not-found",
          "home-link",
          "cart-empty-state",
          "cart-badge",
          "discounted-total");

  private HttpResponse create(String suiteKey, String sharding, String... engines) {
    StringBuilder targets = new StringBuilder("[");
    for (int i = 0; i < engines.length; i++) {
      targets.append(i == 0 ? "" : ",");
      if (engines[i].startsWith("bs-")) {
        targets.append("{\"executor\":\"BROWSERSTACK\",\"profileKey\":\"").append(engines[i]);
      } else {
        targets.append("{\"executor\":\"LOCAL\",\"engine\":\"").append(engines[i]);
      }
      targets.append("\"}");
    }
    String body =
        "{\"suiteKey\":\""
            + suiteKey
            + "\",\"targets\":"
            + targets
            + "],\"trigger\":\"MANUAL\",\"idempotencyKey\":\""
            + UUID.randomUUID()
            + "\",\"fixture\":{\"mode\":\"PASS\",\"seed\":42}"
            + (sharding == null ? "" : ",\"sharding\":" + sharding)
            + "}";
    var response = post(publicPort, "/api/v1/projects/" + LocalProject.ID + "/runs", body, null);
    return new HttpResponse(response.statusCode(), response.body());
  }

  private record HttpResponse(int status, String body) {}

  private String createOk(String suiteKey, String sharding, String... engines) {
    var response = create(suiteKey, sharding, engines);
    assertThat(response.status()).as(response.body()).isEqualTo(202);
    return JsonPath.read(response.body(), "$.id");
  }

  private String run(String runId) {
    var response = get(publicPort, "/api/v1/runs/" + runId);
    assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
    return response.body();
  }

  private List<Map<String, Object>> targets(String runId) {
    return JsonPath.read(run(runId), "$.targets");
  }

  @SuppressWarnings("unchecked")
  private static List<String> cases(Map<String, Object> target) {
    return (List<String>) target.get("caseKeys");
  }

  @Test
  void durationBalancedWritesOneTargetPerShardWithEveryCaseOncePerEngine() {
    String runId =
        createOk(
            "catalog-regression",
            "{\"mode\":\"DURATION_BALANCED\",\"shards\":3}",
            "chromium",
            "firefox");
    var targets = targets(runId);
    assertThat(targets)
        .extracting(t -> t.get("targetKey"))
        .containsExactly(
            "local:chromium:0",
            "local:chromium:1",
            "local:chromium:2",
            "local:firefox:0",
            "local:firefox:1",
            "local:firefox:2");
    for (String engine : List.of("chromium", "firefox")) {
      List<String> all = new ArrayList<>();
      for (var t : targets) {
        if (t.get("engine").equals(engine)) {
          assertThat(t.get("shardCount")).isEqualTo(3);
          assertThat(cases(t)).isNotEmpty().isSorted();
          all.addAll(cases(t));
        }
      }
      // SHD-001: every case of the suite exactly once per engine.
      assertThat(all).containsExactlyInAnyOrderElementsOf(CATALOG);
    }
    assertThat(count("SELECT count(*) FROM target_case_assignments")).isEqualTo(24);
    String sharding = JsonPath.read(run(runId), "$.sharding.mode");
    assertThat(sharding).isEqualTo("DURATION_BALANCED");
  }

  @Test
  void aNativeShardIsClaimedWithPlaywrightsSplitAndMustReportExactlyIt() {
    String runId =
        createOk("catalog-regression", "{\"mode\":\"PLAYWRIGHT_NATIVE\",\"shards\":4}", "chromium");
    var targets = targets(runId);
    // Playwright 1.65.1's own --shard=i/4 split of the suite (verified in the worker tests).
    assertThat(targets)
        .extracting(ShardingApiTest::cases)
        .containsExactly(
            sorted(CATALOG.subList(0, 3)),
            sorted(CATALOG.subList(3, 6)),
            sorted(CATALOG.subList(6, 9)),
            sorted(CATALOG.subList(9, 12)));

    // Every shard has the same queued_at, so which one comes first is up to the id.
    Claim claim = claim("chromium");
    assertThat((String) JsonPath.read(claim.body(), "$.shard.mode")).isEqualTo("PLAYWRIGHT_NATIVE");
    int index = JsonPath.read(claim.body(), "$.shard.index");
    assertThat((Integer) JsonPath.read(claim.body(), "$.shard.count")).isEqualTo(4);
    List<String> claimed = JsonPath.read(claim.body(), "$.caseKeys");
    assertThat(claimed)
        .containsExactlyElementsOf(sorted(CATALOG.subList(3 * index, 3 * index + 3)));
    assertThat(start(claim).statusCode()).isEqualTo(200);

    // A case of another shard is not this attempt's to report.
    List<String> otherShard = new ArrayList<>(claimed.subList(0, 2));
    otherShard.add(CATALOG.get(index == 0 ? 11 : 0));
    var wrong = complete(claim, "k-wrong", "COMPLETED_WITH_RESULTS", results(otherShard, Map.of()));
    assertThat(wrong.statusCode()).as(wrong.body()).isEqualTo(422);
    var right = complete(claim, "k-right", "COMPLETED_WITH_RESULTS", results(claimed, Map.of()));
    assertThat(right.statusCode()).as(right.body()).isEqualTo(200);
    assertThat((String) JsonPath.read(right.body(), "$.targetStatus")).isEqualTo("PASSED");
  }

  @Test
  void anUnshardedRunHasNoShardInTheClaimAndNoAssignments() {
    String runId = createOk("checkout-smoke", null, "chromium");
    assertThat(targets(runId).getFirst().get("caseKeys")).isNull();
    Claim claim = claim("chromium");
    assertThat((Object) JsonPath.read(claim.body(), "$.shard")).isNull();
    assertThat((List<String>) JsonPath.read(claim.body(), "$.caseKeys")).hasSize(6);
    assertThat(count("SELECT count(*) FROM target_case_assignments")).isZero();
  }

  @Test
  void invalidShardingIs400AndCreatesNothing() {
    String[] bad = {
      "{\"mode\":\"NONE\",\"shards\":2}",
      "{\"mode\":\"DURATION_BALANCED\",\"shards\":5}",
      "{\"mode\":\"PLAYWRIGHT_NATIVE\",\"shards\":0}",
      "{\"mode\":\"SMART\",\"shards\":2}",
    };
    for (String sharding : bad) {
      var response = create("checkout-smoke", sharding, "chromium");
      assertThat(response.status()).as(sharding + " → " + response.body()).isEqualTo(400);
    }
    var cloud =
        create(
            "checkout-smoke",
            "{\"mode\":\"DURATION_BALANCED\",\"shards\":2}",
            "chromium",
            "bs-win11-chrome-latest");
    assertThat(cloud.status()).as(cloud.body()).isEqualTo(400);
    assertThat(cloud.body()).contains("sharding.mode");
    assertThat(count("SELECT count(*) FROM runs")).isZero();
  }

  // ---- reruns --------------------------------------------------------------------------------

  private HttpResponse rerun(String runId, String scope) {
    var response =
        post(
            publicPort,
            "/api/v1/runs/" + runId + "/rerun",
            "{\"scope\":\"" + scope + "\",\"idempotencyKey\":\"" + UUID.randomUUID() + "\"}",
            null);
    return new HttpResponse(response.statusCode(), response.body());
  }

  private String results(List<String> keys, Map<String, String> statuses) {
    StringBuilder out = new StringBuilder("[");
    for (int i = 0; i < keys.size(); i++) {
      String key = keys.get(i);
      String status = statuses.getOrDefault(key, "PASSED");
      out.append(i == 0 ? "" : ",")
          .append("{\"caseKey\":\"")
          .append(key)
          .append("\",\"status\":\"")
          .append(status)
          .append("\",\"durationMs\":900,\"retryCount\":0,\"errorClass\":")
          .append(
              switch (status) {
                case "PASSED" -> "null";
                case "TIMED_OUT" -> "\"TEST_TIMEOUT\"";
                default -> "\"ASSERTION\"";
              })
          .append(",\"errorMessage\":")
          .append(status.equals("PASSED") ? "null" : "\"boom\"")
          .append('}');
    }
    return out.append(']').toString();
  }

  private void finish(Claim claim, Map<String, String> statuses) {
    assertThat(start(claim).statusCode()).isEqualTo(200);
    List<String> keys = JsonPath.read(claim.body(), "$.caseKeys");
    var done =
        complete(
            claim, "k-" + UUID.randomUUID(), "COMPLETED_WITH_RESULTS", results(keys, statuses));
    assertThat(done.statusCode()).as(done.body()).isEqualTo(200);
  }

  @Test
  void failedCasesRerunsOnlyWhatDidNotPassMergingTheShardsOfAnEngine() {
    String runId =
        createOk("catalog-regression", "{\"mode\":\"PLAYWRIGHT_NATIVE\",\"shards\":2}", "chromium");
    // catalog-order is in shard 0; cart-badge and home-link in shard 1 (the claim order is up to
    // the ids, so both get the same outcomes and keep the ones for their own cases).
    Map<String, String> outcomes =
        Map.of("catalog-order", "FAILED", "cart-badge", "FAILED", "home-link", "TIMED_OUT");
    finish(claim("chromium"), outcomes);
    finish(claim("chromium"), outcomes);
    assertThat((String) JsonPath.read(run(runId), "$.status")).isEqualTo("FAILED");

    var response = rerun(runId, "FAILED_CASES");
    assertThat(response.status()).as(response.body()).isEqualTo(202);
    String rerunId = JsonPath.read(response.body(), "$.id");
    var targets = targets(rerunId);
    assertThat(targets).hasSize(1);
    assertThat(targets.getFirst().get("targetKey")).isEqualTo("local:chromium:0");
    assertThat(cases(targets.getFirst()))
        .containsExactly("cart-badge", "catalog-order", "home-link");
    assertThat((String) JsonPath.read(run(rerunId), "$.sharding.mode")).isEqualTo("NONE");
    assertThat((String) JsonPath.read(run(rerunId), "$.parentRunId")).isEqualTo(runId);

    Claim claim = claim("chromium");
    assertThat((Object) JsonPath.read(claim.body(), "$.shard")).isNull();
    assertThat((List<String>) JsonPath.read(claim.body(), "$.caseKeys"))
        .containsExactly("cart-badge", "catalog-order", "home-link");
    finish(claim, Map.of());
    assertThat((String) JsonPath.read(run(rerunId), "$.status")).isEqualTo("PASSED");
  }

  @Test
  void failedCasesTakesEveryCaseOfATargetThatNeverReported() {
    String runId = createOk("checkout-smoke", null, "chromium", "firefox");
    finish(claim("chromium"), Map.of("cart-total", "FAILED"));
    Claim lost = claim("firefox");
    assertThat(start(lost).statusCode()).isEqualTo(200);
    var infra =
        complete(
            lost.attemptId(),
            lost.token(),
            "k-infra",
            "INFRA_ERROR",
            "[]",
            "{\"errorClass\":\"BROWSER_LAUNCH\",\"message\":\"no browser\"}");
    assertThat(infra.statusCode()).as(infra.body()).isEqualTo(200);
    // max_attempts 3: the target is retried, so finish its attempts the same way.
    while (count(
            "SELECT count(*) FROM run_targets WHERE engine = 'firefox' AND finished_at IS NULL")
        > 0) {
      jdbc.sql("UPDATE run_targets SET not_before = NULL").update();
      Claim again = claim("firefox");
      assertThat(start(again).statusCode()).isEqualTo(200);
      complete(
          again.attemptId(),
          again.token(),
          "k-" + UUID.randomUUID(),
          "INFRA_ERROR",
          "[]",
          "{\"errorClass\":\"BROWSER_LAUNCH\",\"message\":\"no browser\"}");
    }

    var response = rerun(runId, "FAILED_CASES");
    assertThat(response.status()).as(response.body()).isEqualTo(202);
    String rerunId = JsonPath.read(response.body(), "$.id");
    var targets = targets(rerunId);
    assertThat(targets)
        .extracting(t -> t.get("targetKey"))
        .containsExactly("local:chromium:0", "local:firefox:0");
    assertThat(cases(targets.get(0))).containsExactly("cart-total");
    assertThat(cases(targets.get(1))).containsExactlyElementsOf(sorted(CHECKOUT_CASES));
  }

  @Test
  void failedCasesOnARunWithNothingFailedIs422() {
    String runId = createOk("checkout-smoke", null, "chromium");
    finish(claim("chromium"), Map.of());
    var response = rerun(runId, "FAILED_CASES");
    assertThat(response.status()).as(response.body()).isEqualTo(422);
    assertThat(response.body()).contains("invalid-rerun");
  }

  @Test
  void rerunAllOfAShardedRunKeepsTheShardsAndTheirCases() {
    String runId =
        createOk("catalog-regression", "{\"mode\":\"DURATION_BALANCED\",\"shards\":2}", "chromium");
    finish(claim("chromium"), Map.of());
    finish(claim("chromium"), Map.of());
    var response = rerun(runId, "ALL");
    assertThat(response.status()).as(response.body()).isEqualTo(202);
    String rerunId = JsonPath.read(response.body(), "$.id");
    var before = targets(runId);
    var after = targets(rerunId);
    assertThat(after)
        .extracting(t -> t.get("targetKey"))
        .containsExactlyElementsOf(before.stream().map(t -> t.get("targetKey")).toList());
    assertThat(after)
        .extracting(ShardingApiTest::cases)
        .containsExactlyElementsOf(before.stream().map(ShardingApiTest::cases).toList());
    assertThat((String) JsonPath.read(run(rerunId), "$.sharding.mode"))
        .isEqualTo("DURATION_BALANCED");
  }

  private static List<String> sorted(List<String> keys) {
    Set<String> unique = new HashSet<>(keys);
    assertThat(unique).hasSize(keys.size());
    return keys.stream().sorted().toList();
  }
}

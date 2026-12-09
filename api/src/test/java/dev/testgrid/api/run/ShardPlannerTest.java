package dev.testgrid.api.run;

import static dev.testgrid.api.support.PropertyCheck.forAll;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import dev.testgrid.api.domain.PredictionSource;
import dev.testgrid.api.domain.ShardingMode;
import dev.testgrid.api.duration.DurationModel.CasePrediction;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import org.junit.jupiter.api.Test;

/**
 * PRD-11 FR-3 / T4 (ARCHITECTURE §7): the shard plans. SHD-001 (every case in exactly one shard)
 * and the LPT guarantees are properties over random suites (CONFLICT_REGISTER N60).
 */
class ShardPlannerTest {

  private static CasePrediction c(String key, long ms) {
    return new CasePrediction(key, ms, PredictionSource.MANIFEST);
  }

  private static List<CasePrediction> cases(long... ms) {
    List<CasePrediction> out = new ArrayList<>();
    for (int i = 0; i < ms.length; i++) {
      out.add(c("case-" + (char) ('a' + i), ms[i]));
    }
    return out;
  }

  private static long load(List<String> shard, List<CasePrediction> cases) {
    Map<String, Long> ms = new HashMap<>();
    cases.forEach(x -> ms.put(x.caseKey(), x.predictedMs()));
    return shard.stream().mapToLong(ms::get).sum();
  }

  // ---- PLAYWRIGHT_NATIVE ---------------------------------------------------------------------

  @Test
  void nativeIsPlaywrightsContiguousSplitWithTheRemainderFirst() {
    // What Playwright 1.65.1 printed for catalog-regression (12 tests) with --list --shard=i/5.
    List<String> catalog =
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
    assertThat(ShardPlanner.playwrightNative(catalog, 5))
        .extracting(List::size)
        .containsExactly(3, 3, 2, 2, 2);
    assertThat(ShardPlanner.playwrightNative(catalog, 4).get(1))
        .containsExactly("catalog-links", "product-detail-lamp", "product-detail-bottle");
    assertThat(ShardPlanner.playwrightNative(catalog, 1)).containsExactly(catalog);
  }

  // ---- DURATION_BALANCED -------------------------------------------------------------------

  @Test
  void lptGivesTheLongestCaseToTheLightestShard() {
    // 30, 12, 12, 4, 4, 1, 1 on 2 shards, each to the lighter one: 30 → A; 12 → B (12);
    // 12 → B (24); 4 → B (28); 4 → B (32, as 28 < 30); 1 → A (31); 1 → A (32).
    var plan = ShardPlanner.plan(ShardingMode.DURATION_BALANCED, cases(30, 12, 12, 4, 4, 1, 1), 2);
    assertThat(plan.get(0)).containsExactly("case-a", "case-f", "case-g");
    assertThat(plan.get(1)).containsExactly("case-b", "case-c", "case-d", "case-e");
    // Loads 32 and 32: here LPT is optimal.
  }

  @Test
  void zeroPredictionsStillFillEveryShard() {
    var plan = ShardPlanner.plan(ShardingMode.DURATION_BALANCED, cases(0, 0, 0, 0, 0), 4);
    assertThat(plan).allSatisfy(shard -> assertThat(shard).isNotEmpty());
  }

  @Test
  void moreShardsThanCasesIsRefused() {
    assertThatThrownBy(() -> ShardPlanner.plan(ShardingMode.PLAYWRIGHT_NATIVE, cases(1, 2), 3))
        .isInstanceOf(IllegalArgumentException.class);
    assertThatThrownBy(() -> ShardPlanner.plan(ShardingMode.DURATION_BALANCED, cases(1), 0))
        .isInstanceOf(IllegalArgumentException.class);
  }

  // ---- properties ----------------------------------------------------------------------------

  record Suite(List<CasePrediction> cases, int shards) {}

  private static Suite suite(Random r, int maxCases) {
    int n = 1 + r.nextInt(maxCases);
    List<CasePrediction> cases = new ArrayList<>(n);
    for (int i = 0; i < n; i++) {
      long ms =
          switch (r.nextInt(4)) {
            case 0 -> 0;
            case 1 -> new long[] {1_000, 4_000, 12_000, 30_000}[r.nextInt(4)];
            default -> r.nextInt(60_001);
          };
      cases.add(c("case-" + i, ms));
    }
    return new Suite(cases, 1 + r.nextInt(Math.min(4, n)));
  }

  private static List<Suite> smaller(Suite s) {
    List<Suite> out = new ArrayList<>();
    for (int i = 0; i < s.cases().size(); i++) {
      List<CasePrediction> fewer = new ArrayList<>(s.cases());
      fewer.remove(i);
      if (fewer.size() >= s.shards()) {
        out.add(new Suite(fewer, s.shards()));
      }
    }
    return out;
  }

  @Test
  void everyCaseIsInExactlyOneShardInManifestOrder() {
    forAll(
        "SHD-001: each case in exactly one shard",
        3_000,
        r -> suite(r, 40),
        ShardPlannerTest::smaller,
        s -> {
          List<String> manifest = s.cases().stream().map(CasePrediction::caseKey).toList();
          for (ShardingMode mode : ShardingMode.values()) {
            int shards = mode == ShardingMode.NONE ? 1 : s.shards();
            var plan = ShardPlanner.plan(mode, s.cases(), shards);
            assertThat(plan).as("%s shards", mode).hasSize(shards);
            assertThat(plan.stream().flatMap(List::stream))
                .as("%s: every case once", mode)
                .containsExactlyInAnyOrderElementsOf(manifest);
            for (List<String> shard : plan) {
              assertThat(shard).as("%s: no empty shard", mode).isNotEmpty();
              assertThat(shard)
                  .as("%s: manifest order within a shard", mode)
                  .isSortedAccordingTo((a, b) -> manifest.indexOf(a) - manifest.indexOf(b));
            }
            // Deterministic: the same input gives the same plan.
            assertThat(ShardPlanner.plan(mode, s.cases(), shards)).isEqualTo(plan);
          }
        });
  }

  @Test
  void lptIsWithinGrahamsListSchedulingBound() {
    // Any greedy list schedule: makespan ≤ total/m + (1 − 1/m)·p_max, so ≤ 2·OPT.
    forAll(
        "LPT within total/m + (1 - 1/m) p_max",
        3_000,
        r -> suite(r, 40),
        ShardPlannerTest::smaller,
        s -> {
          var plan = ShardPlanner.plan(ShardingMode.DURATION_BALANCED, s.cases(), s.shards());
          long makespan = plan.stream().mapToLong(shard -> load(shard, s.cases())).max().orElse(0);
          long total = s.cases().stream().mapToLong(CasePrediction::predictedMs).sum();
          long pMax = s.cases().stream().mapToLong(CasePrediction::predictedMs).max().orElse(0);
          int m = s.shards();
          // m·makespan ≤ total + (m − 1)·p_max, in integers.
          assertThat(m * makespan).isLessThanOrEqualTo(total + (m - 1) * pMax);
        });
  }

  @Test
  void lptIsWithinFourThirdsOfOptimalOnSmallSuites() {
    // Graham 1969: LPT ≤ (4/3 − 1/(3m))·OPT. OPT by brute force over every assignment.
    forAll(
        "LPT within (4/3 - 1/3m) OPT",
        400,
        r -> suite(r, 8),
        ShardPlannerTest::smaller,
        s -> {
          var plan = ShardPlanner.plan(ShardingMode.DURATION_BALANCED, s.cases(), s.shards());
          long lpt = plan.stream().mapToLong(shard -> load(shard, s.cases())).max().orElse(0);
          long opt = optimal(s.cases(), s.shards());
          int m = s.shards();
          // lpt ≤ (4m − 1)/(3m) · opt, in integers.
          assertThat(3L * m * lpt).isLessThanOrEqualTo((4L * m - 1) * opt);
        });
  }

  private static long optimal(List<CasePrediction> cases, int m) {
    long[] loads = new long[m];
    return best(cases, 0, loads, Long.MAX_VALUE);
  }

  private static long best(List<CasePrediction> cases, int i, long[] loads, long bound) {
    long current = 0;
    for (long l : loads) {
      current = Math.max(current, l);
    }
    if (current >= bound) {
      return bound;
    }
    if (i == cases.size()) {
      return current;
    }
    long result = bound;
    for (int s = 0; s < loads.length; s++) {
      loads[s] += cases.get(i).predictedMs();
      result = Math.min(result, best(cases, i + 1, loads, result));
      loads[s] -= cases.get(i).predictedMs();
    }
    return result;
  }
}

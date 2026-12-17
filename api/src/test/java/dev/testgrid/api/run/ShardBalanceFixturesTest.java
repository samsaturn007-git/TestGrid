package dev.testgrid.api.run;

import static org.assertj.core.api.Assertions.assertThat;

import dev.testgrid.api.domain.ShardingMode;
import dev.testgrid.api.duration.DurationModel;
import dev.testgrid.api.duration.DurationModel.CaseInput;
import dev.testgrid.api.duration.DurationModel.CasePrediction;
import dev.testgrid.api.manifest.LoadedSuite;
import dev.testgrid.api.manifest.ManifestLoader;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * PRD-11 AC-4 (SHD-002): on every suite of the repository manifest, DURATION_BALANCED's predicted
 * shard spread (heaviest − lightest shard) is no worse than round-robin's (case i to shard i mod n,
 * in manifest order) at 2, 3 and 4 shards. The predictions are what a run with no history gets
 * (manifest, else the 10 s default), as on a fresh stack.
 */
class ShardBalanceFixturesTest {

  private static final long DEFAULT_CASE_MS = 10_000;

  private static long spread(List<List<String>> shards, Map<String, Long> ms) {
    List<Long> loads = new ArrayList<>();
    for (List<String> shard : shards) {
      loads.add(shard.stream().mapToLong(ms::get).sum());
    }
    return loads.stream().mapToLong(Long::longValue).max().orElse(0)
        - loads.stream().mapToLong(Long::longValue).min().orElse(0);
  }

  private static List<List<String>> roundRobin(List<CasePrediction> cases, int n) {
    List<List<String>> out = new ArrayList<>();
    for (int i = 0; i < n; i++) {
      out.add(new ArrayList<>());
    }
    for (int i = 0; i < cases.size(); i++) {
      out.get(i % n).add(cases.get(i).caseKey());
    }
    return out;
  }

  @Test
  void balancedIsNeverWiderThanRoundRobinOnTheManifestSuites() {
    List<LoadedSuite> suites = new ManifestLoader().load(Path.of("../worker"));
    int compared = 0;
    for (LoadedSuite loaded : suites) {
      List<CaseInput> inputs =
          loaded.suite().cases().stream()
              .map(c -> new CaseInput(c.caseKey(), c.expectedDurationMs()))
              .toList();
      List<CasePrediction> cases = DurationModel.perCase(inputs, Map.of(), DEFAULT_CASE_MS);
      Map<String, Long> ms = new HashMap<>();
      cases.forEach(c -> ms.put(c.caseKey(), c.predictedMs()));
      for (int n = 2; n <= Math.min(4, cases.size()); n++) {
        long balanced = spread(ShardPlanner.plan(ShardingMode.DURATION_BALANCED, cases, n), ms);
        long robin = spread(roundRobin(cases, n), ms);
        assertThat(balanced)
            .as(
                "%s at %d shards: balanced %d ms vs round-robin %d ms",
                loaded.suite().suiteKey(), n, balanced, robin)
            .isLessThanOrEqualTo(robin);
        compared++;
      }
    }
    // checkout-smoke, catalog-regression and synthetic-duration at 2, 3 and 4 shards each, and
    // visual-smoke (3 cases) at 2 and 3.
    assertThat(compared).isEqualTo(11);
  }

  @Test
  void onTheSyntheticMixBalancedIsStrictlyTighter() {
    LoadedSuite mix =
        new ManifestLoader()
            .load(Path.of("../worker")).stream()
                .filter(s -> s.suite().suiteKey().equals("synthetic-duration"))
                .findFirst()
                .orElseThrow();
    List<CasePrediction> cases =
        DurationModel.perCase(
            mix.suite().cases().stream()
                .map(c -> new CaseInput(c.caseKey(), c.expectedDurationMs()))
                .toList(),
            Map.of(),
            DEFAULT_CASE_MS);
    Map<String, Long> ms = new HashMap<>();
    cases.forEach(c -> ms.put(c.caseKey(), c.predictedMs()));
    for (int n = 2; n <= 3; n++) {
      assertThat(spread(ShardPlanner.plan(ShardingMode.DURATION_BALANCED, cases, n), ms))
          .isLessThan(spread(roundRobin(cases, n), ms));
    }
  }
}

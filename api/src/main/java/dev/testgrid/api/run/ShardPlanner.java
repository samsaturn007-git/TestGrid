package dev.testgrid.api.run;

import dev.testgrid.api.domain.ShardingMode;
import dev.testgrid.api.duration.DurationModel.CasePrediction;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.PriorityQueue;

/**
 * PRD-11 FR-3 (ARCHITECTURE §7): which cases each shard of an engine runs. Pure; every case lands
 * in exactly one shard (SHD-001), and each shard lists its cases in manifest order.
 */
public final class ShardPlanner {

  private ShardPlanner() {}

  /**
   * @param cases the suite revision's cases in manifest order, with their predictions
   * @param shards 1 … number of cases
   * @return one list of case keys per shard, index i for shard i
   */
  public static List<List<String>> plan(ShardingMode mode, List<CasePrediction> cases, int shards) {
    if (shards < 1 || shards > cases.size()) {
      throw new IllegalArgumentException(
          "shards must be 1 … " + cases.size() + " (the number of cases), got " + shards);
    }
    return switch (mode) {
      case NONE -> List.of(cases.stream().map(CasePrediction::caseKey).toList());
      case PLAYWRIGHT_NATIVE ->
          playwrightNative(cases.stream().map(CasePrediction::caseKey).toList(), shards);
      case DURATION_BALANCED -> durationBalanced(cases, shards);
    };
  }

  /**
   * The split {@code playwright test --shard=i/n} makes, reproduced from Playwright 1.65.1's {@code
   * filterForShard} (CONFLICT_REGISTER N56). With {@code fullyParallel: true} and no serial suites
   * or {@code beforeAll} hooks, each test is its own group, so shards are contiguous slices of the
   * test order: each gets ⌊c/n⌋ tests and the first {@code c mod n} get one more. The worker tests
   * check this against Playwright's own {@code --list --shard}, and the worker refuses a run whose
   * split differs from its claim. O(c).
   */
  static List<List<String>> playwrightNative(List<String> ordered, int shards) {
    int base = ordered.size() / shards;
    int extra = ordered.size() % shards;
    List<List<String>> out = new ArrayList<>(shards);
    int from = 0;
    for (int i = 0; i < shards; i++) {
      int size = base + (i < extra ? 1 : 0);
      out.add(List.copyOf(ordered.subList(from, from + size)));
      from += size;
    }
    return out;
  }

  /** A shard's running load in the min-heap. */
  private record Bin(int index, long loadMs, int count) {}

  /**
   * Greedy LPT: longest predicted case first, each to the currently lightest shard, found with a
   * min-heap on (load, cases so far, index). O(c log c + c log s). The case count in the key means
   * that while loads tie (zero-ms predictions) every shard gets a case before any gets a second, so
   * no shard is ever empty. Ties between equal predictions go to manifest order, so the plan is
   * deterministic.
   */
  static List<List<String>> durationBalanced(List<CasePrediction> cases, int shards) {
    Map<String, Integer> position = new HashMap<>();
    for (int i = 0; i < cases.size(); i++) {
      position.put(cases.get(i).caseKey(), i);
    }
    List<CasePrediction> longestFirst = new ArrayList<>(cases);
    // List.sort is stable: equal predictions keep manifest order.
    longestFirst.sort(Comparator.comparingLong(CasePrediction::predictedMs).reversed());

    PriorityQueue<Bin> heap =
        new PriorityQueue<>(
            Comparator.comparingLong(Bin::loadMs)
                .thenComparingInt(Bin::count)
                .thenComparingInt(Bin::index));
    List<List<String>> out = new ArrayList<>(shards);
    for (int i = 0; i < shards; i++) {
      heap.add(new Bin(i, 0, 0));
      out.add(new ArrayList<>());
    }
    for (CasePrediction c : longestFirst) {
      Bin lightest = heap.poll();
      out.get(lightest.index()).add(c.caseKey());
      heap.add(
          new Bin(lightest.index(), lightest.loadMs() + c.predictedMs(), lightest.count() + 1));
    }
    List<List<String>> ordered = new ArrayList<>(shards);
    for (List<String> shard : out) {
      shard.sort(Comparator.comparingInt(position::get));
      ordered.add(List.copyOf(shard));
    }
    return ordered;
  }
}

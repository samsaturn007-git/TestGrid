package dev.testgrid.api.dispatch;

import static dev.testgrid.api.support.PropertyCheck.forAll;
import static org.assertj.core.api.Assertions.assertThat;

import dev.testgrid.api.domain.Engine;
import dev.testgrid.api.domain.PredictionSource;
import dev.testgrid.api.duration.DurationModel;
import dev.testgrid.api.duration.DurationModel.CaseInput;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/**
 * PRD-11 T3: properties of the two schedulers over random inputs, with {@link
 * dev.testgrid.api.support.PropertyCheck} (CONFLICT_REGISTER N60):
 *
 * <ul>
 *   <li>ordering: {@code select} returns the first {@code free} of one total order, the documented
 *       one;
 *   <li>the order of waiting targets never changes while they wait (LPT_AGING);
 *   <li>starvation: no target waits longer than the bound in ARCHITECTURE §3, with event-driven or
 *       timer-only ticks and any window at least the cap, and the cap is never exceeded;
 *   <li>no priority inversion: no tick releases a target while a better-ranked one in the window
 *       waits, and everything outside the window is newer than everything in it;
 *   <li>SCHED-002: with no history the prediction is deterministic and the bound still holds.
 * </ul>
 *
 * <p>Aging weights are dyadic (k / 2^m) and times whole milliseconds, so {@code p + w × wait} and
 * the reference comparison below are exact in a double and can't disagree by rounding.
 */
class SchedulerPropertiesTest {

  private static final Instant T0 = DispatchModel.T0;
  private static final long[] CLASSES = {1_000, 4_000, 12_000, 30_000};

  // ---- generators --------------------------------------------------------------------------

  /** k / 2^m with k in 1..1000 and m in 0..12: from about 0.00024 to 1000, as the DB allows. */
  private static double weight(Random r) {
    return (1 + r.nextInt(1000)) / (double) (1L << r.nextInt(13));
  }

  /** A prediction: none (0), a duration class, or any whole number of ms up to a minute. */
  private static long prediction(Random r) {
    return switch (r.nextInt(5)) {
      case 0 -> 0;
      case 1, 2 -> CLASSES[r.nextInt(CLASSES.length)];
      default -> r.nextInt(60_001);
    };
  }

  record Pick(List<DispatchRepository.Candidate> candidates, int free, double w, long nowMs) {
    @Override
    public String toString() {
      return "free="
          + free
          + " w="
          + w
          + " now="
          + nowMs
          + " candidates="
          + candidates.stream()
              .map(c ->
                  c.targetId().toString().substring(24)
                      + "@"
                      + (c.queuedAt().toEpochMilli() - T0.toEpochMilli())
                      + "/"
                      + c.predictedMs())
              .toList();
    }
  }

  private static Pick pick(Random r) {
    int n = r.nextInt(61);
    List<DispatchRepository.Candidate> candidates = new ArrayList<>(n);
    long last = 0;
    long latest = 0;
    for (int i = 0; i < n; i++) {
      // A third share the previous arrival, so ties on queued_at are common.
      long queued = r.nextInt(3) == 0 ? last : r.nextInt(600_001);
      last = queued;
      latest = Math.max(latest, queued);
      candidates.add(
          new DispatchRepository.Candidate(
              new UUID(r.nextLong(), r.nextLong()),
              UUID.randomUUID(),
              Engine.CHROMIUM,
              T0.plusMillis(queued),
              prediction(r)));
    }
    return new Pick(candidates, r.nextInt(73) - 2, weight(r), latest + r.nextInt(3_600_001));
  }

  private static List<Pick> smallerPicks(Pick p) {
    List<Pick> smaller = new ArrayList<>();
    for (int i = 0; i < p.candidates().size(); i++) {
      List<DispatchRepository.Candidate> fewer = new ArrayList<>(p.candidates());
      fewer.remove(i);
      smaller.add(new Pick(fewer, p.free(), p.w(), p.nowMs()));
    }
    return smaller;
  }

  /**
   * The documented LPT_AGING order, written independently of the scheduler: i goes before j when
   * {@code p_i − p_j > w × (a_i − a_j)}, ties by (queued_at, id).
   */
  private static Comparator<DispatchRepository.Candidate> lptOrder(double w) {
    return (i, j) -> {
      double lhs = (double) (i.predictedMs() - j.predictedMs());
      double rhs = w * (double) (i.queuedAt().toEpochMilli() - j.queuedAt().toEpochMilli());
      if (lhs != rhs) {
        return lhs > rhs ? -1 : 1;
      }
      return FifoScheduler.ORDER.compare(i, j);
    };
  }

  // ---- ordering ----------------------------------------------------------------------------

  @Test
  void selectReturnsTheFirstFreeOfTheDocumentedOrder() {
    forAll(
        "select is the top-k of the documented order",
        2_000,
        SchedulerPropertiesTest::pick,
        SchedulerPropertiesTest::smallerPicks,
        p -> {
          Instant now = T0.plusMillis(p.nowMs());
          int k = Math.max(0, Math.min(p.free(), p.candidates().size()));
          var lpt = new LptAgingScheduler(p::w).select(p.candidates(), p.free(), now);
          var fifo = new FifoScheduler().select(p.candidates(), p.free(), now);
          assertThat(lpt)
              .containsExactlyElementsOf(
                  p.candidates().stream().sorted(lptOrder(p.w())).limit(k).toList());
          assertThat(fifo)
              .containsExactlyElementsOf(
                  p.candidates().stream().sorted(FifoScheduler.ORDER).limit(k).toList());
          // Never invents, repeats or drops below what fits.
          assertThat(new HashSet<>(lpt)).hasSize(k);
          assertThat(p.candidates()).containsAll(lpt);
        });
  }

  @Test
  void theOrderOfWaitingTargetsNeverChangesAsTheyWait() {
    forAll(
        "LPT_AGING order is time-invariant",
        1_000,
        r -> new Pick(pick(r).candidates(), 1_000, weight(r), 600_000 + r.nextInt(86_400_000)),
        SchedulerPropertiesTest::smallerPicks,
        p -> {
          var scheduler = new LptAgingScheduler(p::w);
          int all = p.candidates().size();
          var atNow = scheduler.select(p.candidates(), all, T0.plusMillis(p.nowMs()));
          var aDayLater =
              scheduler.select(p.candidates(), all, T0.plusMillis(p.nowMs() + 86_400_000));
          assertThat(aDayLater).containsExactlyElementsOf(atNow);
        });
  }

  // ---- the starvation bound, the cap and priority inversion --------------------------------

  record Workload(DispatchModel.Config config, double w, List<DispatchModel.Job> jobs) {
    @Override
    public String toString() {
      return config + " w=" + w + " jobs=" + jobs;
    }
  }

  private static Workload workload(Random r, PredictionMode mode) {
    int cap = 1 + r.nextInt(4);
    long[] ticks = {0, 0, 250, 1_000, 5_000};
    var config = new DispatchModel.Config(cap, cap + r.nextInt(9), ticks[r.nextInt(ticks.length)]);
    // Weights from 1/64 to 16: wide enough to reach both pure-LPT-like and FIFO-like behaviour.
    double w = (1 + r.nextInt(64)) / 64.0 * (1L << r.nextInt(5));
    int n = 1 + r.nextInt(80);
    List<long[]> suites = mode == PredictionMode.NO_HISTORY ? noHistorySuites(r) : null;
    List<DispatchModel.Job> jobs = new ArrayList<>(n);
    long arrival = 0;
    for (int id = 0; id < n; id++) {
      arrival += r.nextInt(4) == 0 ? 0 : r.nextInt(8_000);
      long predicted = suites == null ? prediction(r) : suites.get(r.nextInt(suites.size()))[0];
      // The real duration misses the prediction by up to ±50 %; the bound uses the real one.
      long base = predicted == 0 ? 4_000 : predicted;
      long duration = Math.max(1, Math.round(base * (0.5 + r.nextDouble())));
      jobs.add(new DispatchModel.Job(id, arrival, predicted, duration));
    }
    return new Workload(config, w, jobs);
  }

  private enum PredictionMode {
    ANY,
    NO_HISTORY
  }

  /** Drop one job (ids renumbered, order kept), or halve one job's duration. */
  private static List<Workload> smallerWorkloads(Workload wl) {
    List<Workload> smaller = new ArrayList<>();
    List<DispatchModel.Job> jobs = wl.jobs();
    for (int drop = 0; drop < jobs.size(); drop++) {
      List<DispatchModel.Job> fewer = new ArrayList<>();
      for (DispatchModel.Job j : jobs) {
        if (j.id() != drop) {
          fewer.add(new DispatchModel.Job(fewer.size(), j.arrival(), j.predicted(), j.duration()));
        }
      }
      smaller.add(new Workload(wl.config(), wl.w(), fewer));
    }
    for (DispatchModel.Job j : jobs) {
      if (j.duration() > 1) {
        List<DispatchModel.Job> shorter = new ArrayList<>(jobs);
        shorter.set(
            j.id(), new DispatchModel.Job(j.id(), j.arrival(), j.predicted(), j.duration() / 2));
        smaller.add(new Workload(wl.config(), wl.w(), shorter));
      }
    }
    return smaller;
  }

  private static void boundAndCapHold(Workload wl) {
    var trace = DispatchModel.run(wl.jobs(), wl.config(), new LptAgingScheduler(wl::w));
    assertThat(trace.start()).as("every job started").doesNotContain(-1L);
    assertThat(trace.maxRunning()).as("slots in use").isLessThanOrEqualTo(wl.config().cap());
    assertThat(DispatchModel.boundViolation(wl.jobs(), wl.config(), wl.w(), trace))
        .as("ARCHITECTURE §3 bound")
        .isNull();
  }

  @Test
  void noTargetWaitsLongerThanTheBoundAndTheCapHolds() {
    var report =
        forAll(
            "LPT_AGING wait bound",
            1_500,
            r -> workload(r, PredictionMode.ANY),
            SchedulerPropertiesTest::smallerWorkloads,
            SchedulerPropertiesTest::boundAndCapHold);
    assertThat(report.tries()).isPositive();
  }

  @Test
  void noTickReleasesATargetWhileABetterRankedOneWaits() {
    forAll(
        "no priority inversion",
        1_000,
        r -> workload(r, PredictionMode.ANY),
        SchedulerPropertiesTest::smallerWorkloads,
        wl -> {
          var trace = DispatchModel.run(wl.jobs(), wl.config(), new LptAgingScheduler(wl::w));
          Comparator<DispatchRepository.Candidate> order = lptOrder(wl.w());
          for (DispatchModel.Tick tick : trace.ticks()) {
            // A free slot is only ever left empty when the window has run out of targets.
            assertThat(tick.released().size())
                .as("tick at %d", tick.at())
                .isEqualTo(
                    Math.max(
                        0,
                        Math.min(
                            tick.free(), tick.released().size() + tick.leftInWindow().size())));
            for (int released : tick.released()) {
              for (int waiting : tick.leftInWindow()) {
                assertThat(order.compare(candidate(wl, released), candidate(wl, waiting)))
                    .as("tick at %d released %d over %d", tick.at(), released, waiting)
                    .isNegative();
              }
            }
            // The window is the oldest: whatever is outside it is newer than all of it.
            for (int outside : tick.outside()) {
              for (int inside : concat(tick.released(), tick.leftInWindow())) {
                assertThat(
                        FifoScheduler.ORDER.compare(candidate(wl, inside), candidate(wl, outside)))
                    .as("tick at %d: %d outside the window, %d inside", tick.at(), outside, inside)
                    .isNegative();
              }
            }
          }
        });
  }

  private static DispatchRepository.Candidate candidate(Workload wl, int id) {
    return DispatchModel.candidate(wl.jobs().get(id));
  }

  private static List<Integer> concat(List<Integer> a, List<Integer> b) {
    List<Integer> all = new ArrayList<>(a);
    all.addAll(b);
    return all;
  }

  // ---- SCHED-002: no history ---------------------------------------------------------------

  private static final long DEFAULT_CASE_MS = 10_000;

  /** A suite with no history: 1–15 cases, some with a manifest expectation, some without. */
  private static List<CaseInput> suite(Random r) {
    int n = 1 + r.nextInt(15);
    List<CaseInput> cases = new ArrayList<>(n);
    for (int i = 0; i < n; i++) {
      cases.add(new CaseInput("case-" + i, r.nextInt(5) < 2 ? null : 100 + r.nextInt(59_901)));
    }
    return cases;
  }

  /** A few suites' predictions with an empty history, as {@code {predictedMs}}. */
  private static List<long[]> noHistorySuites(Random r) {
    List<long[]> out = new ArrayList<>();
    for (int i = 0, n = 1 + r.nextInt(4); i < n; i++) {
      out.add(
          new long[] {DurationModel.predict(suite(r), Map.of(), DEFAULT_CASE_MS).predictedMs()});
    }
    return out;
  }

  @Test
  void withNoHistoryThePredictionIsDeterministic() {
    forAll(
        "no-history prediction is deterministic",
        2_000,
        r -> {
          List<CaseInput> cases = suite(r);
          List<CaseInput> shuffled = new ArrayList<>(cases);
          Collections.shuffle(shuffled, r);
          return List.of(cases, shuffled);
        },
        pair -> {
          var first = DurationModel.predict(pair.get(0), Map.of(), DEFAULT_CASE_MS);
          var again = DurationModel.predict(pair.get(0), new HashMap<>(), DEFAULT_CASE_MS);
          var shuffled = DurationModel.predict(pair.get(1), Map.of(), DEFAULT_CASE_MS);
          assertThat(again).isEqualTo(first);
          assertThat(shuffled).isEqualTo(first);
          long expected =
              pair.get(0).stream()
                  .mapToLong(c ->
                      c.expectedDurationMs() == null ? DEFAULT_CASE_MS : c.expectedDurationMs())
                  .sum();
          assertThat(first.predictedMs()).isEqualTo(expected);
          // No history means no suite median either: manifest, or the default if any case lacks
          // one.
          boolean anyMissing = pair.get(0).stream().anyMatch(c -> c.expectedDurationMs() == null);
          assertThat(first.source())
              .isEqualTo(anyMissing ? PredictionSource.DEFAULT : PredictionSource.MANIFEST);
        });
  }

  @Test
  void withNoHistoryNoTargetWaitsLongerThanTheBound() {
    forAll(
        "SCHED-002 wait bound with no history",
        1_000,
        r -> workload(r, PredictionMode.NO_HISTORY),
        SchedulerPropertiesTest::smallerWorkloads,
        SchedulerPropertiesTest::boundAndCapHold);
  }
}

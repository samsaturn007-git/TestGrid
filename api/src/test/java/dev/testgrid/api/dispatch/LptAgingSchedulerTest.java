package dev.testgrid.api.dispatch;

import static org.assertj.core.api.Assertions.assertThat;

import dev.testgrid.api.domain.Engine;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Random;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;

/**
 * PRD-11 FR-2 / T2: LPT_AGING orders by {@code predicted_ms + w × wait_ms}, and its starvation
 * bound (ARCHITECTURE §3) holds. The bound is checked by a discrete-event simulation of the
 * dispatcher over many seeded random workloads; T3 adds the jqwik properties.
 */
class LptAgingSchedulerTest {

  private static final Instant T0 = Instant.parse("2026-12-07T00:00:00Z");

  private static DispatchRepository.Candidate c(int id, long queuedMs, long predictedMs) {
    return new DispatchRepository.Candidate(
        new UUID(0L, id), new UUID(1L, id), Engine.CHROMIUM, T0.plusMillis(queuedMs), predictedMs);
  }

  private static LptAgingScheduler lpt(double w) {
    return new LptAgingScheduler(() -> w);
  }

  // ---- ordering ----------------------------------------------------------------------------

  @Test
  void longestPredictedFirstWhenTheyArriveTogether() {
    var s = c(1, 0, 1_000);
    var m = c(2, 0, 4_000);
    var xl = c(3, 0, 30_000);
    var l = c(4, 0, 12_000);
    assertThat(lpt(1).select(List.of(s, m, xl, l), 4, T0)).containsExactly(xl, l, m, s);
  }

  @Test
  void agingLetsAnOldShortTargetBeatANewLongOne() {
    // At now = 40 s: the S target scores 1 000 + 1 × 40 000 = 41 000, the XL 30 000 + 0.
    var oldShort = c(1, 0, 1_000);
    var newLong = c(2, 40_000, 30_000);
    assertThat(lpt(1).select(List.of(newLong, oldShort), 1, T0.plusSeconds(40)))
        .containsExactly(oldShort);
    // At 20 s the short one has only aged to 21 000.
    var earlier = c(3, 20_000, 30_000);
    assertThat(lpt(1).select(List.of(earlier, oldShort), 1, T0.plusSeconds(20)))
        .containsExactly(earlier);
  }

  @Test
  void equalScoresGoToTheOlderTargetThenTheSmallerId() {
    // 5 000 + 1 × 5 000 = 10 000 = 10 000 + 0.
    var older = c(9, 0, 5_000);
    var newer = c(1, 5_000, 10_000);
    var twin = c(2, 5_000, 10_000);
    assertThat(lpt(1).select(List.of(twin, newer, older), 3, T0.plusSeconds(5)))
        .containsExactly(older, newer, twin);
  }

  @Test
  void neverMoreThanFreeAndNothingWhenTheCapIsFull() {
    var all = List.of(c(1, 0, 1), c(2, 0, 2), c(3, 0, 3));
    assertThat(lpt(1).select(all, 2, T0)).hasSize(2);
    assertThat(lpt(1).select(all, 0, T0)).isEmpty();
    assertThat(lpt(1).select(all, -1, T0)).isEmpty();
    assertThat(lpt(1).select(List.of(), 3, T0)).isEmpty();
  }

  @Test
  void theOrderOfWaitingTargetsDoesNotChangeAsTheyWait() {
    // effective_i − effective_j = (p_i − w a_i) − (p_j − w a_j): the wait cancels out.
    Random random = new Random(7);
    List<DispatchRepository.Candidate> waiting = new ArrayList<>();
    for (int i = 0; i < 200; i++) {
      waiting.add(c(i, random.nextInt(600_000), 1_000L * random.nextInt(40)));
    }
    var at10Min = lpt(0.5).select(waiting, waiting.size(), T0.plusSeconds(600));
    var at3Hours = lpt(0.5).select(waiting, waiting.size(), T0.plusSeconds(3 * 3600));
    assertThat(at3Hours).containsExactlyElementsOf(at10Min);
  }

  @Test
  void aLargeWeightIsFifoAndATinyOneIsPureLpt() {
    Random random = new Random(11);
    List<DispatchRepository.Candidate> waiting = new ArrayList<>();
    for (int i = 0; i < 100; i++) {
      // Distinct arrivals a whole second apart, predictions under 40 s.
      waiting.add(c(i, 1_000L * i, 1_000L * random.nextInt(40)));
    }
    Instant now = T0.plusSeconds(100);
    // w = 1000: one ms of waiting outweighs any 40 s prediction gap 25 times over.
    assertThat(lpt(1000).select(waiting, 100, now))
        .containsExactlyElementsOf(new FifoScheduler().select(waiting, 100, now));
    // w = 1e-9: 100 s of waiting is worth 0.0001 ms, less than any 1 s prediction gap.
    assertThat(lpt(1e-9).select(waiting, 100, now))
        .extracting(DispatchRepository.Candidate::predictedMs)
        .isSortedAccordingTo(Comparator.reverseOrder());
  }

  // ---- the starvation bound ------------------------------------------------------------------

  /** One simulated target. Times are ms from the start of the simulation. */
  private record Job(int id, long arrival, long predicted, long duration) {}

  /** When each job started, by job id. */
  private record Trace(long[] start) {}

  /**
   * The dispatcher with the cap always honoured and a tick on every arrival and every completion (a
   * nudge on each, so τ = 0): finished targets free their slot, arrivals join the queue, then the
   * scheduler fills the free slots from the {@link Scheduler#WINDOW} oldest waiting targets.
   */
  private static Trace simulate(List<Job> jobs, int cap, Scheduler scheduler) {
    long[] start = new long[jobs.size()];
    long[] finish = new long[jobs.size()];
    java.util.Arrays.fill(start, -1);
    List<Job> byArrival = jobs.stream().sorted(Comparator.comparingLong(Job::arrival)).toList();
    List<Job> waiting = new ArrayList<>();
    List<Job> running = new ArrayList<>();
    int next = 0;
    int done = 0;
    while (done < jobs.size()) {
      long t = Long.MAX_VALUE;
      if (next < byArrival.size()) {
        t = byArrival.get(next).arrival();
      }
      for (Job r : running) {
        t = Math.min(t, finish[r.id()]);
      }
      final long now = t;
      done += (int) running.stream().filter(r -> finish[r.id()] <= now).count();
      running.removeIf(r -> finish[r.id()] <= now);
      while (next < byArrival.size() && byArrival.get(next).arrival() <= now) {
        waiting.add(byArrival.get(next++));
      }
      int free = cap - running.size();
      if (free > 0 && !waiting.isEmpty()) {
        List<DispatchRepository.Candidate> window =
            waiting.stream()
                .map(j -> c(j.id(), j.arrival(), j.predicted()))
                .sorted(FifoScheduler.ORDER)
                .limit(Scheduler.WINDOW)
                .toList();
        for (var chosen : scheduler.select(window, free, T0.plusMillis(now))) {
          Job job = jobs.get((int) chosen.targetId().getLeastSignificantBits());
          start[job.id()] = now;
          finish[job.id()] = now + job.duration();
          waiting.remove(job);
          running.add(job);
        }
      }
    }
    return new Trace(start);
  }

  @Test
  void pureLptStarvesAShortTargetAndAgingBoundsItsWait() {
    // One slot. A long target and a short one arrive at 0; another long one every 10 s for 10 min.
    List<Job> jobs = new ArrayList<>();
    jobs.add(new Job(0, 0, 1_000, 1_000));
    for (int i = 1; i <= 61; i++) {
      jobs.add(new Job(i, 10_000L * (i - 1), 30_000, 30_000));
    }
    // w = 0 is what PUT /scheduler refuses for LPT_AGING: the short target waits for the stream.
    Trace pure = simulate(jobs, 1, lpt(0));
    assertThat(pure.start()[0]).isGreaterThan(600_000);

    // w = 1: Δ = (30 000 − 1 000) / 1 = 29 s. Only the long targets of 0, 10 and 20 s may go
    // first, so the wait is at most (0 + 3 × 30 000) / 1 = 90 s, and here it is exactly that.
    Trace aged = simulate(jobs, 1, lpt(1));
    assertThat(aged.start()[0]).isEqualTo(90_000);
  }

  @Test
  void everyTargetStartsWithinTheDocumentedBound() {
    long[] classes = {1_000, 4_000, 12_000, 30_000};
    double[] weights = {0.25, 0.5, 1, 2, 4};
    int checked = 0;
    for (int seed = 1; seed <= 300; seed++) {
      Random random = new Random(seed);
      int cap = 1 + random.nextInt(4);
      double w = weights[random.nextInt(weights.length)];
      int n = 20 + random.nextInt(100);
      List<Job> jobs = new ArrayList<>(n);
      long arrival = 0;
      for (int id = 0; id < n; id++) {
        // A burst (same ms) a quarter of the time, otherwise a gap of up to 8 s.
        arrival += random.nextInt(4) == 0 ? 0 : random.nextInt(8_000);
        // Heavy-tailed: mostly S, sometimes XL; one in ten has no prediction (stored as 0).
        long predicted =
            random.nextInt(10) == 0
                ? 0
                : classes[Math.min(3, (int) (-Math.log(random.nextDouble()) * 0.9))];
        // The real duration misses the prediction by up to ±50 %; the bound uses the real one.
        long base = predicted == 0 ? 4_000 : predicted;
        long duration = Math.max(1, Math.round(base * (0.5 + random.nextDouble())));
        jobs.add(new Job(id, arrival, predicted, duration));
      }
      Trace trace = simulate(jobs, cap, lpt(w));
      long pMax = jobs.stream().mapToLong(Job::predicted).max().orElseThrow();

      for (Job x : jobs) {
        long[] start = trace.start();
        // R_x: what targets already holding a slot at a_x still had to run.
        long residual =
            jobs.stream()
                .filter(j -> start[j.id()] < x.arrival())
                .mapToLong(j -> Math.max(0, start[j.id()] + j.duration() - x.arrival()))
                .sum();
        // S_x: not started before a_x, arrived no later than a_x + Δ_x, Δ_x = (P_MAX − p_x) / w.
        double horizon = x.arrival() + (pMax - x.predicted()) / w;
        long overtakers =
            jobs.stream()
                .filter(j -> j.id() != x.id())
                .filter(j -> start[j.id()] >= x.arrival() && j.arrival() <= horizon)
                .mapToLong(Job::duration)
                .sum();
        long wait = start[x.id()] - x.arrival();
        // W_x ≤ (R_x + Σ_{j ∈ S_x} d_j) / c, kept in integers.
        assertThat(wait * cap)
            .as("seed %d cap %d w %s target %d", seed, cap, w, x.id())
            .isLessThanOrEqualTo(residual + overtakers);
        checked++;

        // And nobody who arrived after a_x + Δ_x ever started before x.
        for (Job j : jobs) {
          if (j.arrival() > horizon) {
            assertThat(start[j.id()])
                .as("seed %d: target %d overtook %d from beyond the horizon", seed, j.id(), x.id())
                .isGreaterThanOrEqualTo(start[x.id()]);
          }
        }
      }
    }
    assertThat(checked).isGreaterThan(300 * 20);
  }

  @Test
  void theSimulationIsTheSameAsFifoWhenEveryPredictionIsEqual() {
    // The all-equal mixture: aging is the only difference left, and it orders by arrival.
    List<Job> jobs =
        IntStream.range(0, 50).mapToObj(i -> new Job(i, 500L * i, 4_000, 4_000)).toList();
    long[] lptStarts = simulate(jobs, 2, lpt(1)).start();
    long[] fifoStarts = simulate(jobs, 2, new FifoScheduler()).start();
    assertThat(lptStarts).containsExactly(fifoStarts);
  }
}

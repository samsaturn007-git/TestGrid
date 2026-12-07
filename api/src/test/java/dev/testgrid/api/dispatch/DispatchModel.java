package dev.testgrid.api.dispatch;

import dev.testgrid.api.domain.Engine;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;

/**
 * A model of the PRD-04 dispatcher for simulations (PRD-11 T2, T3): a global cap of {@code cap}
 * slots, a window of the {@code window} oldest waiting targets, and a {@link Scheduler} that picks
 * from it. A released target holds its slot for its real duration, then frees it. Ticks come either
 * on every arrival and completion ({@code tickMs = 0}, the nudges) or only every {@code tickMs}
 * (the timer alone, the worst case).
 *
 * <p>Job ids are their index in the list; candidate ids are {@code new UUID(0, id)}, so a smaller
 * id is also a smaller UUID.
 */
final class DispatchModel {

  static final Instant T0 = Instant.parse("2026-12-07T00:00:00Z");

  private DispatchModel() {}

  /** One target. Times are ms from the start; {@code predicted} 0 means "no prediction". */
  record Job(int id, long arrival, long predicted, long duration) {
    @Override
    public String toString() {
      return "J" + id + "(a=" + arrival + " p=" + predicted + " d=" + duration + ")";
    }
  }

  record Config(int cap, int window, long tickMs) {}

  /** One tick that released something or left targets waiting. Lists hold job ids. */
  record Tick(
      long at,
      int free,
      List<Integer> released,
      List<Integer> leftInWindow,
      List<Integer> outside) {}

  /** {@code start[id]} when each job started; the ticks; the most slots ever in use at once. */
  record Trace(long[] start, List<Tick> ticks, int maxRunning) {}

  static DispatchRepository.Candidate candidate(Job job) {
    return new DispatchRepository.Candidate(
        new UUID(0L, job.id()),
        new UUID(1L, job.id()),
        Engine.CHROMIUM,
        T0.plusMillis(job.arrival()),
        job.predicted());
  }

  static Trace run(List<Job> jobs, Config config, Scheduler scheduler) {
    // The real window (500) is larger than the largest cap (64), so a tick with a free slot always
    // has enough candidates; a model with a smaller window would leave slots idle for no reason.
    if (config.window() < config.cap()) {
      throw new IllegalArgumentException("window must be at least the cap");
    }
    for (int i = 0; i < jobs.size(); i++) {
      if (jobs.get(i).id() != i) {
        throw new IllegalArgumentException("job ids must be their index");
      }
    }
    long[] start = new long[jobs.size()];
    long[] finish = new long[jobs.size()];
    Arrays.fill(start, -1);
    List<Job> byArrival =
        jobs.stream()
            .sorted(Comparator.comparingLong(Job::arrival).thenComparing(Job::id))
            .toList();
    List<Job> waiting = new ArrayList<>();
    List<Job> running = new ArrayList<>();
    List<Tick> ticks = new ArrayList<>();
    int next = 0;
    int finished = 0;
    int maxRunning = 0;
    long now = -1;
    while (finished < jobs.size()) {
      // The next moment anything changes.
      long event = Long.MAX_VALUE;
      if (next < byArrival.size()) {
        event = byArrival.get(next).arrival();
      }
      for (Job r : running) {
        event = Math.min(event, finish[r.id()]);
      }
      if (event == Long.MAX_VALUE) {
        throw new IllegalStateException("targets wait with free slots and nothing left to happen");
      }
      // Every change is after the previous tick: what was due then was handled then.
      long t =
          config.tickMs() == 0
              ? event
              : ((event + config.tickMs() - 1) / config.tickMs()) * config.tickMs();
      now = t;
      final long at = now;
      finished += (int) running.stream().filter(r -> finish[r.id()] <= at).count();
      running.removeIf(r -> finish[r.id()] <= at);
      while (next < byArrival.size() && byArrival.get(next).arrival() <= at) {
        waiting.add(byArrival.get(next++));
      }
      int free = config.cap() - running.size();
      if (waiting.isEmpty()) {
        continue;
      }
      List<DispatchRepository.Candidate> window =
          waiting.stream()
              .map(DispatchModel::candidate)
              .sorted(FifoScheduler.ORDER)
              .limit(config.window())
              .toList();
      List<Integer> released = new ArrayList<>();
      if (free > 0) {
        for (var chosen : scheduler.select(window, free, T0.plusMillis(at))) {
          Job job = jobs.get((int) chosen.targetId().getLeastSignificantBits());
          if (!waiting.remove(job)) {
            throw new IllegalStateException("released " + job + " twice or never queued");
          }
          start[job.id()] = at;
          finish[job.id()] = at + job.duration();
          running.add(job);
          released.add(job.id());
        }
      }
      maxRunning = Math.max(maxRunning, running.size());
      List<Integer> inWindow =
          window.stream().map(c -> (int) c.targetId().getLeastSignificantBits()).toList();
      ticks.add(
          new Tick(
              at,
              free,
              released,
              inWindow.stream().filter(id -> !released.contains(id)).toList(),
              waiting.stream().map(Job::id).filter(id -> !inWindow.contains(id)).toList()));
    }
    return new Trace(start, ticks, maxRunning);
  }

  /**
   * ARCHITECTURE §3: the right-hand side of {@code c·W_x ≤ c·τ + R_x + Σ_{j∈S_x} (d_j + τ)} for
   * every job, where {@code S_x} is every other job not started before {@code a_x} that arrived by
   * {@code a_x + (P_MAX − p_x)/w}. Returns null when every job is within it, else a description of
   * the first one that is not.
   */
  static String boundViolation(List<Job> jobs, Config config, double w, Trace trace) {
    long[] start = trace.start();
    long tau = config.tickMs();
    int c = config.cap();
    long pMax = jobs.stream().mapToLong(Job::predicted).max().orElse(0);
    for (Job x : jobs) {
      long residual = 0;
      for (Job j : jobs) {
        if (start[j.id()] < x.arrival()) {
          residual += Math.max(0, start[j.id()] + j.duration() - x.arrival());
        }
      }
      double horizon = x.arrival() + (pMax - x.predicted()) / w;
      long overtakers = 0;
      for (Job j : jobs) {
        if (j.id() != x.id() && start[j.id()] >= x.arrival() && j.arrival() <= horizon) {
          overtakers += j.duration() + tau;
        }
      }
      long wait = start[x.id()] - x.arrival();
      if (wait * c > c * tau + residual + overtakers) {
        return x
            + " waited "
            + wait
            + " ms, bound ("
            + c * tau
            + " + "
            + residual
            + " + "
            + overtakers
            + ") / "
            + c;
      }
      for (Job j : jobs) {
        if (j.arrival() > horizon && start[j.id()] < start[x.id()]) {
          return j + " started before " + x + " from beyond its horizon " + horizon;
        }
      }
    }
    return null;
  }
}

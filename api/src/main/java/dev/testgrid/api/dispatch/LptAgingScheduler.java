package dev.testgrid.api.dispatch;

import dev.testgrid.api.domain.SchedulerPolicy;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.PriorityQueue;
import java.util.function.DoubleSupplier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;

/**
 * PRD-11 FR-2: longest predicted first, with aging. Each candidate scores {@code effective =
 * predicted_ms + w × wait_ms}, where {@code w} is {@code scheduler_settings.aging_weight} and
 * {@code wait_ms = now − queued_at} in database time. The highest score goes first; ties go to the
 * older target, then the smaller id, so the order is total and repeatable.
 *
 * <p>Cost: the heap is built bottom-up in O(n), and each of the k releases is an O(log n) poll, so
 * a tick costs O(n + k log n) over a window of n ≤ {@link Scheduler#WINDOW} candidates.
 *
 * <p><b>Why aging bounds the wait</b> (ARCHITECTURE §3, written out there). Between two waiting
 * targets i and j, i outranks j exactly when {@code p_i − p_j > w × (a_i − a_j)}, where a is the
 * arrival time ({@code queued_at}). The wait cancels out, so the order of any pair never changes
 * while both wait. LPT_AGING is therefore the same as sorting by the fixed key {@code a − p / w}. A
 * target j that arrives later than {@code a_x + (p_j − p_x) / w} can never go before x, so nothing
 * that arrives more than {@code Δ = P_MAX / w} after x overtakes it. With w = 0 the bound is gone
 * (pure LPT starves short targets), which is why LPT_AGING requires w > 0.
 */
@Component
public class LptAgingScheduler implements Scheduler {

  private final DoubleSupplier agingWeight;

  @Autowired
  public LptAgingScheduler(SchedulerSettingsRepository settings) {
    this(() -> settings.current().agingWeight());
  }

  LptAgingScheduler(DoubleSupplier agingWeight) {
    this.agingWeight = agingWeight;
  }

  @Override
  public SchedulerPolicy policy() {
    return SchedulerPolicy.LPT_AGING;
  }

  @Override
  public List<DispatchRepository.Candidate> select(
      List<DispatchRepository.Candidate> candidates, int free, Instant now) {
    if (free <= 0 || candidates.isEmpty()) {
      return List.of();
    }
    double w = agingWeight.getAsDouble();
    List<Ranked> ranked = new ArrayList<>(candidates.size());
    for (DispatchRepository.Candidate c : candidates) {
      ranked.add(new Ranked(effective(c, w, now), c));
    }
    // PriorityQueue(Collection) heapifies bottom-up: O(n), not n inserts.
    PriorityQueue<Ranked> heap = new PriorityQueue<>(ranked);
    int k = Math.min(free, heap.size());
    List<DispatchRepository.Candidate> chosen = new ArrayList<>(k);
    for (int i = 0; i < k; i++) {
      chosen.add(heap.poll().candidate());
    }
    return chosen;
  }

  /** {@code predicted_ms + w × wait_ms}; a clock that went backwards counts as no wait. */
  static double effective(DispatchRepository.Candidate c, double w, Instant now) {
    long waitMs = Math.max(0, Duration.between(c.queuedAt(), now).toMillis());
    return c.predictedMs() + w * waitMs;
  }

  /** Heap entry. Natural order puts the next target to release first. */
  private record Ranked(double effective, DispatchRepository.Candidate candidate)
      implements Comparable<Ranked> {

    @Override
    public int compareTo(Ranked other) {
      int byScore = Double.compare(other.effective, effective);
      return byScore != 0 ? byScore : FifoScheduler.ORDER.compare(candidate, other.candidate);
    }
  }
}

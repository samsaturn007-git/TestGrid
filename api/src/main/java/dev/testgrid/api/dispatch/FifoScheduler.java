package dev.testgrid.api.dispatch;

import dev.testgrid.api.domain.SchedulerPolicy;
import java.time.Instant;
import java.util.Comparator;
import java.util.List;
import org.springframework.stereotype.Component;

/**
 * PRD-11 FR-2: first come, first served, by {@code (queued_at, id)}. O(n log n) for n candidates.
 */
@Component
public class FifoScheduler implements Scheduler {

  static final Comparator<DispatchRepository.Candidate> ORDER =
      Comparator.comparing(DispatchRepository.Candidate::queuedAt)
          .thenComparing(DispatchRepository.Candidate::targetId);

  @Override
  public SchedulerPolicy policy() {
    return SchedulerPolicy.FIFO;
  }

  @Override
  public List<DispatchRepository.Candidate> select(
      List<DispatchRepository.Candidate> candidates, int free, Instant now) {
    return candidates.stream().sorted(ORDER).limit(Math.max(0, free)).toList();
  }
}

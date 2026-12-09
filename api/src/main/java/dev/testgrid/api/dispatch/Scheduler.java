package dev.testgrid.api.dispatch;

import dev.testgrid.api.domain.SchedulerPolicy;
import java.time.Instant;
import java.util.List;

/**
 * PRD-11 FR-2: which waiting targets the dispatcher releases this tick. The dispatcher hands over a
 * bounded window of dispatchable candidates (at most {@link #WINDOW}, the oldest first) and the
 * number of free sessions; the policy returns at most {@code free} of them, in the order they are
 * to be released. A policy only orders: the cap, the locks and the lease rules stay the
 * dispatcher's, so no policy can breach them (AC-2).
 */
public interface Scheduler {

  /** The candidate window: selection is over at most this many of the oldest waiting targets. */
  int WINDOW = 500;

  SchedulerPolicy policy();

  /**
   * @param candidates dispatchable targets, oldest first, at most {@link #WINDOW}
   * @param free sessions free under the cap, at least 1
   * @param now the database clock, for anything time-based (aging)
   */
  List<DispatchRepository.Candidate> select(
      List<DispatchRepository.Candidate> candidates, int free, Instant now);
}

package dev.testgrid.api.dispatch;

import static org.assertj.core.api.Assertions.assertThat;

import dev.testgrid.api.domain.Engine;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** PRD-11 FR-2: FIFO is (queued_at, id), at most `free` of them. */
class FifoSchedulerTest {

  private static DispatchRepository.Candidate c(String id, long queuedS, long predictedMs) {
    return new DispatchRepository.Candidate(
        UUID.fromString("00000000-0000-4000-8000-00000000000" + id),
        UUID.randomUUID(),
        Engine.CHROMIUM,
        Instant.ofEpochSecond(1_000_000 + queuedS),
        predictedMs);
  }

  @Test
  void oldestFirstWithTheIdBreakingTies() {
    var a = c("1", 10, 99_000);
    var b = c("2", 5, 1_000);
    var tie = c("0", 10, 5_000);
    var picked = new FifoScheduler().select(List.of(a, b, tie), 2, Instant.now());
    assertThat(picked).containsExactly(b, tie);
  }

  @Test
  void neverMoreThanFree() {
    assertThat(new FifoScheduler().select(List.of(c("1", 1, 1), c("2", 2, 1)), 0, Instant.now()))
        .isEmpty();
  }
}

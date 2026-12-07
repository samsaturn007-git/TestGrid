package dev.testgrid.api.dispatch;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import dev.testgrid.api.domain.Engine;
import dev.testgrid.api.domain.SchedulerPolicy;
import dev.testgrid.api.internal.WorkerApi;
import dev.testgrid.api.problem.ApiProblemException;
import dev.testgrid.api.problem.ProblemType;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import javax.sql.DataSource;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;

/**
 * PRD-11 T3: the policy only changes the order. The cap, the outbox (I7), dispatch generations and
 * lease fencing behave the same under FIFO and LPT_AGING, and a pick whose row is locked leaves its
 * slot for the next tick instead of promoting a worse-ranked target (no priority inversion).
 * Against Testcontainers PostgreSQL, with the background loops off.
 */
class DispatchPolicyInvariantsTest extends DispatchTestBase {

  private static final int CAP = 3;

  @Autowired DataSource dataSource;
  @Autowired Reaper reaper;

  private void use(SchedulerPolicy policy) {
    jdbc.sql("UPDATE scheduler_settings SET policy = :p, aging_weight = :w")
        .param("p", policy.name())
        .param("w", policy == SchedulerPolicy.LPT_AGING ? 0.001 : 0.0)
        .update();
  }

  private UUID runPredictedAt(long predictedMs) {
    UUID runId = createRun(Engine.CHROMIUM);
    jdbc.sql(
            "UPDATE run_targets SET predicted_ms = :p, predicted_source = 'MANIFEST'"
                + " WHERE run_id = :r")
        .param("p", predictedMs)
        .param("r", runId)
        .update();
    return runId;
  }

  private void checkInvariants(SchedulerPolicy policy, String when) {
    long used =
        count("SELECT count(*) FROM attempts WHERE status IN ('CLAIMED', 'RUNNING')")
            + count(
                "SELECT count(*) FROM run_targets WHERE status = 'QUEUED'"
                    + " AND dispatched_at IS NOT NULL");
    assertThat(used).as("sessions in use %s", when).isLessThanOrEqualTo(CAP);
    // I7: every dispatch has its outbox row, and the generation counts the dispatches.
    assertThat(count("SELECT count(*) FROM outbox_events"))
        .as("outbox rows %s", when)
        .isEqualTo(count("SELECT count(*) FROM run_events WHERE type = 'TARGET_DISPATCHED'"));
    assertThat(
            count(
                "SELECT count(*) FROM run_targets t WHERE t.dispatch_generation <>"
                    + " (SELECT count(*) FROM run_events e"
                    + " WHERE e.target_id = t.id AND e.type = 'TARGET_DISPATCHED')"))
        .as("generations %s", when)
        .isZero();
    assertThat(
            count(
                "SELECT count(*) FROM run_events WHERE type = 'TARGET_DISPATCHED'"
                    + " AND payload->>'policy' <> '"
                    + policy.name()
                    + "'"))
        .as("recorded policy %s", when)
        .isZero();
  }

  @ParameterizedTest
  @EnumSource(SchedulerPolicy.class)
  void theCapAndTheOutboxHoldThroughRandomClaimsAndCompletions(SchedulerPolicy policy) {
    Random random = new Random(42 + policy.ordinal());
    for (int i = 0; i < 8; i++) {
      runPredictedAt(1_000L * (1 + random.nextInt(30)));
    }
    use(policy);
    List<WorkerApi.ClaimResponse> running = new ArrayList<>();
    int steps = 0;
    while (count("SELECT count(*) FROM run_targets WHERE finished_at IS NULL") > 0) {
      assertThat(++steps).as("steps to finish every target").isLessThan(2_000);
      switch (random.nextInt(5)) {
        case 0, 1 -> dispatcher.dispatchOnce();
        case 2 -> {
          if (count(
                  "SELECT count(*) FROM run_targets WHERE status = 'QUEUED'"
                      + " AND dispatched_at IS NOT NULL")
              > 0) {
            var claim = claim();
            attempts.start(claim.attemptId(), claim.leaseToken());
            running.add(claim);
          }
        }
        case 3 -> {
          // The worker reports an infrastructure error: the target ends there.
          if (!running.isEmpty()) {
            completeAsInfraError(running.remove(random.nextInt(running.size())));
          }
        }
        default -> {
          // The worker vanishes: its lease runs out and the reaper retries the target, or ends
          // it once max_attempts is used up.
          if (!running.isEmpty()) {
            var lost = running.remove(random.nextInt(running.size()));
            jdbc.sql("UPDATE attempts SET leased_until = now() - interval '1 second' WHERE id = :a")
                .param("a", lost.attemptId())
                .update();
            reaper.reapOnce();
            // Skip the retry backoff; the dispatcher still decides when it goes out again.
            jdbc.sql("UPDATE run_targets SET not_before = now() WHERE not_before > now()").update();
          }
        }
      }
      checkInvariants(policy, "after step " + steps);
    }
    // Every target ended, every attempt is kept, and each attempt was one dispatch's claim.
    assertThat(count("SELECT count(*) FROM run_targets WHERE status = 'INFRA_ERROR'")).isEqualTo(8);
    long attemptsMade = count("SELECT count(*) FROM attempts");
    assertThat(attemptsMade)
        .isEqualTo(count("SELECT count(*) FROM run_events WHERE type = 'TARGET_CLAIMED'"))
        .isLessThanOrEqualTo(count("SELECT count(*) FROM outbox_events"));
    // The walk did exercise retries (lost leases), not only first attempts.
    assertThat(count("SELECT count(*) FROM attempts WHERE status = 'ABANDONED'")).isPositive();
    assertThat(attemptsMade).isGreaterThan(8);
  }

  @ParameterizedTest
  @EnumSource(SchedulerPolicy.class)
  void concurrentTicksNeverSpendMoreThanTheCap(SchedulerPolicy policy) throws Exception {
    for (int i = 0; i < 10; i++) {
      runPredictedAt(1_000L * (i + 1));
    }
    use(policy);
    int threads = 8;
    ExecutorService pool = Executors.newFixedThreadPool(threads);
    CountDownLatch go = new CountDownLatch(1);
    try {
      List<Future<Integer>> results = new ArrayList<>();
      for (int i = 0; i < threads; i++) {
        results.add(
            pool.submit(() -> {
              go.await();
              return dispatcher.dispatchOnce().size();
            }));
      }
      go.countDown();
      int total = 0;
      for (Future<Integer> result : results) {
        total += result.get();
      }
      assertThat(total).isEqualTo(CAP);
    } finally {
      pool.shutdownNow();
    }
    checkInvariants(policy, "after concurrent ticks");
    assertThat(count("SELECT max(dispatch_generation) FROM run_targets")).isEqualTo(1);
  }

  @ParameterizedTest
  @EnumSource(SchedulerPolicy.class)
  void anExpiredLeaseIsRetriedWithANewGenerationAndKeepsItsQueuedAt(SchedulerPolicy policy) {
    UUID target = targetOf(runPredictedAt(12_000));
    use(policy);
    OffsetDateTime queuedAt = queuedAt(target);
    dispatcher.dispatchOnce();
    var first = claim();
    attempts.start(first.attemptId(), first.leaseToken());
    jdbc.sql("UPDATE attempts SET leased_until = now() - interval '1 second' WHERE id = :a")
        .param("a", first.attemptId())
        .update();

    reaper.reapOnce();
    jdbc.sql("UPDATE run_targets SET not_before = now() WHERE id = :t").param("t", target).update();
    assertThat(dispatcher.dispatchOnce())
        .singleElement()
        .extracting(Dispatcher.Dispatched::dispatchGeneration)
        .isEqualTo(2);

    // A retry ages from its first arrival (ARCHITECTURE §3), and the old message is fenced.
    assertThat(queuedAt(target)).isEqualTo(queuedAt);
    var stale =
        catchThrowableOfType(
            ApiProblemException.class,
            () ->
                attempts.claim(target, new WorkerApi.ClaimRequest("w-old", UUID.randomUUID(), 1)));
    assertThat(stale.type()).isEqualTo(ProblemType.STALE_DISPATCH);
    checkInvariants(policy, "after the retry");
  }

  @ParameterizedTest
  @EnumSource(SchedulerPolicy.class)
  void aLockedPickKeepsItsSlotRatherThanPromotingAWorseRankedTarget(SchedulerPolicy policy)
      throws Exception {
    // The first-created target is older and short; the second is newer and long. FIFO prefers
    // the first, LPT_AGING (w = 0.001) the second. Either way the other one must not jump in.
    UUID older = targetOf(runPredictedAt(1_000));
    UUID newer = targetOf(runPredictedAt(30_000));
    use(policy);
    jdbc.sql("UPDATE scheduler_settings SET global_max_sessions = 1").update();
    UUID preferred = policy == SchedulerPolicy.FIFO ? older : newer;

    try (Connection other = dataSource.getConnection()) {
      other.setAutoCommit(false);
      // What a claim, the reaper or a cancel does to the row while the dispatcher ticks.
      try (PreparedStatement lock =
          other.prepareStatement("SELECT id FROM run_targets WHERE id = ? FOR UPDATE")) {
        lock.setObject(1, preferred);
        try (ResultSet rs = lock.executeQuery()) {
          assertThat(rs.next()).isTrue();
        }
      }
      assertThat(dispatcher.dispatchOnce()).as("tick while the pick is locked").isEmpty();
      other.rollback();
    }
    assertThat(dispatcher.dispatchOnce())
        .singleElement()
        .extracting(Dispatcher.Dispatched::targetId)
        .isEqualTo(preferred);
    checkInvariants(policy, "after the locked tick");
  }

  private OffsetDateTime queuedAt(UUID target) {
    return jdbc.sql("SELECT queued_at FROM run_targets WHERE id = :t")
        .param("t", target)
        .query(OffsetDateTime.class)
        .single();
  }
}

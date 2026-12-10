package dev.testgrid.api.dispatch;

import dev.testgrid.api.domain.Engine;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** SQL for the dispatcher (ARCHITECTURE §3). Every method runs in the dispatcher's transaction. */
@Repository
public class DispatchRepository {

  /**
   * Key of the transaction-level advisory lock that serialises dispatch ticks. Any API instance can
   * run the dispatcher; only one tick at a time computes and spends the free capacity.
   */
  static final long DISPATCH_LOCK_KEY = 0x7467_6469_7370_0001L; // "tgdisp" + 1

  private final JdbcClient jdbc;

  public DispatchRepository(JdbcClient jdbc) {
    this.jdbc = jdbc;
  }

  /** Blocks until this transaction holds the dispatch lock; released at commit or rollback. */
  public void lock() {
    jdbc.sql("SELECT pg_advisory_xact_lock(:k)").param("k", DISPATCH_LOCK_KEY).query().singleRow();
  }

  /**
   * Sessions in use or promised: active attempts plus targets handed to the broker that no worker
   * has claimed yet. One statement, so both counts come from the same snapshot; a claim moves a
   * target from the second count to the first in one transaction, so the sum never dips.
   */
  public record Capacity(int active, int dispatchedUnclaimed) {
    int used() {
      return active + dispatchedUnclaimed;
    }
  }

  public Capacity capacity() {
    return jdbc.sql(
            """
            SELECT (SELECT count(*) FROM attempts
                     WHERE status IN ('CLAIMED', 'RUNNING'))::int AS active,
                   (SELECT count(*) FROM run_targets
                     WHERE status = 'QUEUED' AND dispatched_at IS NOT NULL)::int AS dispatched
            """)
        .query((rs, i) -> new Capacity(rs.getInt("active"), rs.getInt("dispatched")))
        .single();
  }

  /**
   * A dispatchable target as a policy sees it: when it was queued and its predicted duration
   * (PRD-11 FR-1; 0 for a target created before PRD-11, which had no prediction).
   */
  public record Candidate(
      UUID targetId, UUID runId, Engine engine, Instant queuedAt, long predictedMs) {}

  /** The candidate window and the database clock it was read at. */
  public record Window(Instant now, List<Candidate> candidates) {}

  static final String DISPATCHABLE =
      """
      t.status = 'QUEUED'
        AND t.dispatched_at IS NULL
        AND (t.not_before IS NULL OR t.not_before <= now())
        AND t.attempt_count < t.max_attempts
        AND r.cancel_requested_at IS NULL
      """;

  /**
   * PRD-11 FR-2: up to {@code limit} dispatchable targets, oldest first, read without locking (the
   * dispatch advisory lock keeps other ticks out). Served by {@code run_targets_dispatchable}.
   */
  public Window window(int limit) {
    Instant now = jdbc.sql("SELECT now()").query(OffsetDateTime.class).single().toInstant();
    List<Candidate> candidates =
        jdbc.sql(
                "SELECT t.id, t.run_id, t.engine, t.queued_at, coalesce(t.predicted_ms, 0) AS p"
                    + " FROM run_targets t JOIN runs r ON r.id = t.run_id WHERE "
                    + DISPATCHABLE
                    + " ORDER BY t.queued_at, t.id LIMIT :limit")
            .param("limit", limit)
            .query((rs, i) ->
                new Candidate(
                    rs.getObject("id", UUID.class),
                    rs.getObject("run_id", UUID.class),
                    Engine.fromWireName(rs.getString("engine")),
                    rs.getObject("queued_at", OffsetDateTime.class).toInstant(),
                    rs.getLong("p")))
            .list();
    return new Window(now, candidates);
  }

  /**
   * Locks the selected targets that are still dispatchable, skipping any a claim, the reaper or a
   * cancel holds right now; returns the ids it locked. Conditions are checked again under the lock.
   */
  public Set<UUID> lockDispatchable(Collection<UUID> targetIds) {
    if (targetIds.isEmpty()) {
      return Set.of();
    }
    return new HashSet<>(
        jdbc.sql(
                "SELECT t.id FROM run_targets t JOIN runs r ON r.id = t.run_id WHERE t.id IN"
                    + " (:ids) AND "
                    + DISPATCHABLE
                    + " FOR UPDATE OF t SKIP LOCKED")
            .param("ids", targetIds)
            .query(UUID.class)
            .list());
  }

  /** The new dispatch generation; the old one becomes stale for any claim that carries it. */
  public int markDispatched(UUID targetId) {
    return jdbc.sql(
            """
            UPDATE run_targets
            SET dispatched_at = now(), dispatch_generation = dispatch_generation + 1,
                version = version + 1
            WHERE id = :t AND status = 'QUEUED' AND dispatched_at IS NULL
            RETURNING dispatch_generation
            """)
        .param("t", targetId)
        .query(Integer.class)
        .optional()
        .orElseThrow(() -> new IllegalStateException("locked target " + targetId + " moved"));
  }

  /** PRD-12: the traceparent stored when the run was created; null for runs from before V24. */
  public String runTraceparent(UUID runId) {
    return jdbc.sql("SELECT traceparent FROM runs WHERE id = :id")
        .param("id", runId)
        .query(String.class)
        .optional()
        .orElse(null);
  }

  public long insertOutbox(UUID targetId, String payloadJson, String traceparent) {
    return jdbc.sql(
            """
            INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload,
                                       traceparent)
            VALUES ('run_target', :t, 'TARGET_DISPATCHED', CAST(:p AS jsonb), :tp)
            RETURNING id
            """)
        .param("t", targetId)
        .param("p", payloadJson)
        .param("tp", traceparent)
        .query(Long.class)
        .single();
  }
}

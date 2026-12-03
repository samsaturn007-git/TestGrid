package dev.testgrid.api.chaos;

import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** SQL for the chaos hooks. */
@Repository
public class ChaosRepository {

  public record Inserted(long id, OffsetDateTime occurredAt) {}

  private final JdbcClient jdbc;

  public ChaosRepository(JdbcClient jdbc) {
    this.jdbc = jdbc;
  }

  public boolean runExists(UUID runId) {
    return jdbc.sql("SELECT EXISTS (SELECT 1 FROM runs WHERE id = :r)")
        .param("r", runId)
        .query(Boolean.class)
        .single();
  }

  public boolean targetInRun(UUID targetId, UUID runId) {
    return jdbc.sql("SELECT EXISTS (SELECT 1 FROM run_targets WHERE id = :t AND run_id = :r)")
        .param("t", targetId)
        .param("r", runId)
        .query(Boolean.class)
        .single();
  }

  /** On the database clock, like every other event; the SSE trigger (V7) notifies listeners. */
  public Inserted insertFaultEvent(UUID runId, UUID targetId, String payloadJson) {
    return jdbc.sql(
            """
            INSERT INTO run_events (run_id, target_id, type, payload)
            VALUES (:r, :t, 'FAULT_INJECTED', CAST(:p AS jsonb))
            RETURNING id, occurred_at
            """)
        .param("r", runId)
        .param("t", targetId)
        .param("p", payloadJson)
        .query((rs, i) ->
            new Inserted(rs.getLong("id"), rs.getObject("occurred_at", OffsetDateTime.class)))
        .single();
  }

  public Optional<UUID> runOfTarget(UUID targetId) {
    return jdbc.sql("SELECT run_id FROM run_targets WHERE id = :t")
        .param("t", targetId)
        .query(UUID.class)
        .optional();
  }
}

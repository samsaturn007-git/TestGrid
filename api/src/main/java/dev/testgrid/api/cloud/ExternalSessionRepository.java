package dev.testgrid.api.cloud;

import dev.testgrid.api.domain.AttemptStatus;
import dev.testgrid.api.domain.Executor;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** {@code external_sessions} (contracts §3) for the metadata sync and the run view. */
@Repository
public class ExternalSessionRepository {

  /** A recorded session whose metadata is due: its attempt has ended. */
  public record Pending(UUID id, UUID runId, String buildId, String sessionId) {}

  /** One row for {@code GET /runs/{runId}/external-sessions}. */
  public record Row(
      UUID id,
      UUID targetId,
      String targetKey,
      String profileKey,
      UUID attemptId,
      int attemptNo,
      AttemptStatus attemptStatus,
      boolean hasResults,
      Executor provider,
      String buildId,
      String sessionId,
      String statusRaw,
      boolean verified,
      String dashboardUrl,
      Instant fetchedAt) {}

  private final JdbcClient jdbc;

  public ExternalSessionRepository(JdbcClient jdbc) {
    this.jdbc = jdbc;
  }

  /**
   * Sessions of ended attempts from the last day that were never read, or were still {@code
   * running} when last read over 30 s ago. Oldest first.
   */
  public List<Pending> pending(int limit) {
    return jdbc.sql(
            """
            SELECT e.id, t.run_id, e.external_build_id, e.external_session_id
            FROM external_sessions e
            JOIN attempts a ON a.id = e.attempt_id
            JOIN run_targets t ON t.id = a.target_id
            WHERE (e.fetched_at IS NULL
                   OR (e.status_raw = 'running' AND e.fetched_at < now() - interval '30 seconds'))
              AND e.created_at > now() - interval '1 day'
              AND a.status NOT IN ('CLAIMED', 'RUNNING')
            ORDER BY e.created_at
            LIMIT :n
            """)
        .param("n", limit)
        .query((rs, i) ->
            new Pending(
                rs.getObject("id", UUID.class),
                rs.getObject("run_id", UUID.class),
                rs.getString("external_build_id"),
                rs.getString("external_session_id")))
        .list();
  }

  /** What BrowserStack said; the link only when verified (V18 CHECK). */
  public void update(UUID id, String statusRaw, boolean verified, String dashboardUrl) {
    jdbc.sql(
            """
            UPDATE external_sessions
            SET status_raw = :s, verified = :v, dashboard_url = :u, fetched_at = now(),
                version = version + 1
            WHERE id = :id
            """)
        .param("s", statusRaw)
        .param("v", verified)
        .param("u", verified ? dashboardUrl : null)
        .param("id", id)
        .update();
  }

  /** BrowserStack doesn't know the session (404) or answered nonsense: stop asking. */
  public void giveUp(UUID id) {
    jdbc.sql(
            "UPDATE external_sessions SET fetched_at = now(), version = version + 1 WHERE id = :id")
        .param("id", id)
        .update();
  }

  public List<Row> forRun(UUID runId) {
    return jdbc.sql(
            """
            SELECT e.id, t.id AS target_id, t.target_key, t.profile_key, a.id AS attempt_id,
                   a.attempt_no, a.status AS attempt_status,
                   EXISTS (SELECT 1 FROM case_results c WHERE c.attempt_id = a.id) AS has_results,
                   e.provider, e.external_build_id, e.external_session_id, e.status_raw,
                   e.verified, e.dashboard_url, e.fetched_at
            FROM external_sessions e
            JOIN attempts a ON a.id = e.attempt_id
            JOIN run_targets t ON t.id = a.target_id
            WHERE t.run_id = :r
            ORDER BY t.target_key, a.attempt_no, e.created_at, e.id
            """)
        .param("r", runId)
        .query((rs, i) ->
            new Row(
                rs.getObject("id", UUID.class),
                rs.getObject("target_id", UUID.class),
                rs.getString("target_key"),
                rs.getString("profile_key"),
                rs.getObject("attempt_id", UUID.class),
                rs.getInt("attempt_no"),
                AttemptStatus.valueOf(rs.getString("attempt_status")),
                rs.getBoolean("has_results"),
                Executor.valueOf(rs.getString("provider")),
                rs.getString("external_build_id"),
                rs.getString("external_session_id"),
                rs.getString("status_raw"),
                rs.getBoolean("verified"),
                rs.getString("dashboard_url"),
                toInstant(rs.getObject("fetched_at", OffsetDateTime.class))))
        .list();
  }

  private static Instant toInstant(OffsetDateTime at) {
    return at == null ? null : at.toInstant();
  }
}

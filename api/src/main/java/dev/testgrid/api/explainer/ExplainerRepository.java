package dev.testgrid.api.explainer;

import dev.testgrid.api.domain.FailureCategory;
import java.math.BigDecimal;
import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * PRD-15 tables (V26): {@code explainer_settings}, {@code explainer_usage}, {@code
 * failure_explanations}, {@code explanation_feedback}. Nothing else in the API writes or reads
 * them, and nothing here touches another table (AI-001, {@code ExplainerIsolationTest}).
 */
@Repository
class ExplainerRepository {

  private final JdbcClient jdbc;

  ExplainerRepository(JdbcClient jdbc) {
    this.jdbc = jdbc;
  }

  record Settings(boolean enabled, String updatedBy, Instant updatedAt, int version) {
    static final Settings OFF = new Settings(false, null, null, 0);
  }

  Settings settings(UUID projectId, boolean forUpdate) {
    return jdbc.sql(
            "SELECT enabled, updated_by, updated_at, version FROM explainer_settings"
                + " WHERE project_id = :p"
                + (forUpdate ? " FOR UPDATE" : ""))
        .param("p", projectId)
        .query((rs, i) ->
            new Settings(
                rs.getBoolean("enabled"),
                rs.getString("updated_by"),
                instant(rs, "updated_at"),
                rs.getInt("version")))
        .optional()
        .orElse(Settings.OFF);
  }

  /** Creates the row if missing and locks it, so two changes of one project serialise. */
  void lockSettings(UUID projectId) {
    jdbc.sql(
            "INSERT INTO explainer_settings (project_id) VALUES (:p)"
                + " ON CONFLICT (project_id) DO NOTHING")
        .param("p", projectId)
        .update();
  }

  void saveSettings(UUID projectId, boolean enabled, String actor) {
    jdbc.sql(
            """
            UPDATE explainer_settings
            SET enabled = :e, updated_by = :by, updated_at = now(), version = version + 1
            WHERE project_id = :p
            """)
        .param("p", projectId)
        .param("e", enabled)
        .param("by", actor)
        .update();
  }

  record Usage(int requests, long costMicroUsd, long secondsToNextDay) {}

  /** Today's use on the database clock (UTC), and how long until the caps reset. */
  Usage usageToday(UUID projectId) {
    return jdbc.sql(
            """
            SELECT coalesce(u.requests, 0) AS requests,
                   coalesce(u.cost_micro_usd, 0) AS cost,
                   ceil(extract(epoch FROM (date_trunc('day', now() AT TIME ZONE 'UTC')
                                            + interval '1 day') - (now() AT TIME ZONE 'UTC')))
                     AS reset_s
            FROM (SELECT 1) one
            LEFT JOIN explainer_usage u
              ON u.project_id = :p AND u.day = (now() AT TIME ZONE 'UTC')::date
            """)
        .param("p", projectId)
        .query((rs, i) ->
            new Usage(
                rs.getInt("requests"), rs.getLong("cost"), Math.max(1, rs.getLong("reset_s"))))
        .single();
  }

  /**
   * Counts one more request and adds {@code reserveMicroUsd}, only if both stay within the caps;
   * returns the UTC day it was counted on, or empty when a cap would be passed. One conditional
   * upsert: the row lock it takes makes concurrent reservations queue, and each sees the last.
   */
  Optional<LocalDate> reserve(UUID projectId, int requestCap, long costCap, long reserveMicroUsd) {
    return jdbc.sql(
            """
            INSERT INTO explainer_usage (project_id, day, requests, cost_micro_usd)
            SELECT :p, (now() AT TIME ZONE 'UTC')::date, 1, :reserve
            WHERE 1 <= :requestCap AND :reserve <= :costCap
            ON CONFLICT (project_id, day) DO UPDATE
            SET requests = explainer_usage.requests + 1,
                cost_micro_usd = explainer_usage.cost_micro_usd + EXCLUDED.cost_micro_usd
            WHERE explainer_usage.requests < :requestCap
              AND explainer_usage.cost_micro_usd + EXCLUDED.cost_micro_usd <= :costCap
            RETURNING day
            """)
        .param("p", projectId)
        .param("reserve", reserveMicroUsd)
        .param("requestCap", requestCap)
        .param("costCap", costCap)
        .query((rs, i) -> rs.getObject("day", LocalDate.class))
        .optional();
  }

  /** Replaces the reservation with what the request was measured to cost. */
  void settle(UUID projectId, LocalDate day, long reservedMicroUsd, long actualMicroUsd) {
    jdbc.sql(
            """
            UPDATE explainer_usage
            SET cost_micro_usd = greatest(0, cost_micro_usd - :reserved + :actual)
            WHERE project_id = :p AND day = :day
            """)
        .param("p", projectId)
        .param("day", day)
        .param("reserved", reservedMicroUsd)
        .param("actual", actualMicroUsd)
        .update();
  }

  record NewExplanation(
      UUID projectId,
      UUID groupId,
      ExplainerProvider provider,
      String model,
      String promptVersion,
      ExplanationOutcome outcome,
      String outcomeReason,
      String evidenceJson,
      int evidenceBytes,
      String evidenceSha256,
      ExplanationValidator.Accepted accepted,
      Long inputTokens,
      Long outputTokens,
      long costMicroUsd,
      long latencyMs,
      String requestedBy) {}

  UUID insert(NewExplanation e) {
    ExplanationValidator.Accepted a = e.accepted();
    return jdbc.sql(
            """
            INSERT INTO failure_explanations
              (project_id, failure_group_id, provider, model, prompt_version, outcome,
               outcome_reason, evidence, evidence_bytes, evidence_sha256, summary,
               suspected_category, confidence, uncertainty, citations, input_tokens,
               output_tokens, cost_micro_usd, latency_ms, requested_by)
            VALUES (:p, :g, :provider, :model, :pv, :outcome, :reason, CAST(:evidence AS jsonb),
                    :bytes, :sha, :summary, :category, :confidence, :uncertainty,
                    CAST(:citations AS text[]), :inTok, :outTok, :cost, :latency, :by)
            RETURNING id
            """)
        .param("p", e.projectId())
        .param("g", e.groupId())
        .param("provider", e.provider().name())
        .param("model", e.model())
        .param("pv", e.promptVersion())
        .param("outcome", e.outcome().name())
        .param("reason", e.outcomeReason())
        .param("evidence", e.evidenceJson())
        .param("bytes", e.evidenceBytes())
        .param("sha", e.evidenceSha256())
        .param("summary", a == null ? null : a.summary())
        .param("category", a == null ? null : a.suspectedCategory().name())
        .param("confidence", a == null ? null : a.confidence())
        .param("uncertainty", a == null ? null : a.uncertainty())
        .param("citations", a == null ? null : "{" + String.join(",", a.citations()) + "}")
        .param("inTok", e.inputTokens() == null ? null : e.inputTokens().intValue())
        .param("outTok", e.outputTokens() == null ? null : e.outputTokens().intValue())
        .param("cost", e.costMicroUsd())
        .param("latency", (int) Math.min(Integer.MAX_VALUE, e.latencyMs()))
        .param("by", e.requestedBy())
        .query(UUID.class)
        .single();
  }

  record Row(
      UUID id,
      UUID groupId,
      ExplainerProvider provider,
      String model,
      String promptVersion,
      ExplanationOutcome outcome,
      String outcomeReason,
      String evidenceJson,
      int evidenceBytes,
      String evidenceSha256,
      String summary,
      FailureCategory suspectedCategory,
      BigDecimal confidence,
      String uncertainty,
      List<String> citations,
      Integer inputTokens,
      Integer outputTokens,
      long costMicroUsd,
      int latencyMs,
      String requestedBy,
      Instant createdAt) {}

  private static final String SELECT =
      """
      SELECT id, failure_group_id, provider, model, prompt_version, outcome, outcome_reason,
             evidence::text AS evidence, evidence_bytes, evidence_sha256, summary,
             suspected_category, confidence, uncertainty, citations, input_tokens, output_tokens,
             cost_micro_usd, latency_ms, requested_by, created_at
      FROM failure_explanations
      """;

  /** Newest first, served by {@code failure_explanations_group}. */
  List<Row> forGroup(UUID projectId, UUID groupId, int limit) {
    return jdbc.sql(
            SELECT
                + " WHERE project_id = :p AND failure_group_id = :g"
                + " ORDER BY created_at DESC, id DESC LIMIT :limit")
        .param("p", projectId)
        .param("g", groupId)
        .param("limit", limit)
        .query(ExplainerRepository::map)
        .list();
  }

  Optional<Row> find(UUID projectId, UUID id) {
    return jdbc.sql(SELECT + " WHERE project_id = :p AND id = :id")
        .param("p", projectId)
        .param("id", id)
        .query(ExplainerRepository::map)
        .optional();
  }

  void vote(UUID explanationId, String actor, boolean helpful) {
    jdbc.sql(
            """
            INSERT INTO explanation_feedback (explanation_id, actor, helpful)
            VALUES (:e, :a, :h)
            ON CONFLICT (explanation_id, actor) DO UPDATE
            SET helpful = EXCLUDED.helpful, updated_at = now(),
                version = explanation_feedback.version + 1
            WHERE explanation_feedback.helpful IS DISTINCT FROM EXCLUDED.helpful
            """)
        .param("e", explanationId)
        .param("a", actor)
        .param("h", helpful)
        .update();
  }

  record Votes(int helpful, int unhelpful, Boolean mine) {
    static final Votes NONE = new Votes(0, 0, null);
  }

  Map<UUID, Votes> votes(Collection<UUID> explanationIds, String actor) {
    Map<UUID, Votes> out = new HashMap<>();
    if (explanationIds.isEmpty()) {
      return out;
    }
    jdbc.sql(
            """
            SELECT explanation_id,
                   count(*) FILTER (WHERE helpful) AS up,
                   count(*) FILTER (WHERE NOT helpful) AS down,
                   bool_or(helpful) FILTER (WHERE actor = :a) AS mine
            FROM explanation_feedback
            WHERE explanation_id IN (:ids)
            GROUP BY explanation_id
            """)
        .param("ids", explanationIds)
        .param("a", actor)
        .query(rs -> {
          boolean mine = rs.getBoolean("mine");
          out.put(
              rs.getObject("explanation_id", UUID.class),
              new Votes(rs.getInt("up"), rs.getInt("down"), rs.wasNull() ? null : mine));
        });
    return out;
  }

  private static Row map(ResultSet rs, int i) throws SQLException {
    String category = rs.getString("suspected_category");
    Array citations = rs.getArray("citations");
    return new Row(
        rs.getObject("id", UUID.class),
        rs.getObject("failure_group_id", UUID.class),
        ExplainerProvider.valueOf(rs.getString("provider")),
        rs.getString("model"),
        rs.getString("prompt_version"),
        ExplanationOutcome.valueOf(rs.getString("outcome")),
        rs.getString("outcome_reason"),
        rs.getString("evidence"),
        rs.getInt("evidence_bytes"),
        rs.getString("evidence_sha256"),
        rs.getString("summary"),
        category == null ? null : FailureCategory.valueOf(category),
        rs.getBigDecimal("confidence"),
        rs.getString("uncertainty"),
        citations == null
            ? null
            : Arrays.stream((Object[]) citations.getArray()).map(String::valueOf).toList(),
        (Integer) rs.getObject("input_tokens"),
        (Integer) rs.getObject("output_tokens"),
        rs.getLong("cost_micro_usd"),
        rs.getInt("latency_ms"),
        rs.getString("requested_by"),
        instant(rs, "created_at"));
  }

  private static Instant instant(ResultSet rs, String column) throws SQLException {
    Timestamp t = rs.getTimestamp(column);
    return t == null ? null : t.toInstant();
  }
}

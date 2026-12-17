package dev.testgrid.api.visual;

import dev.testgrid.api.domain.Engine;
import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** {@code visual_comparisons} and {@code visual_baselines} (contracts §3, V25). */
@Repository
public class VisualRepository {

  /** FR-2: what a baseline is for. {@code fixtureMode} is {@code NONE} for a run without one. */
  public record Key(
      UUID projectId,
      String suiteKey,
      String caseKey,
      String snapshotName,
      Engine engine,
      String viewport,
      String fixtureMode) {

    /** One string per key, for the per-key advisory lock taken by approvals. */
    String lockName() {
      return String.join(
          "|",
          "visual",
          projectId.toString(),
          suiteKey,
          caseKey,
          snapshotName,
          engine.wireName(),
          viewport,
          fixtureMode);
    }
  }

  /** Where an attempt's capture belongs: its run, target, suite and engine. */
  public record AttemptContext(
      UUID projectId,
      UUID runId,
      UUID targetId,
      String suiteKey,
      Engine engine,
      String fixtureMode) {}

  public record Baseline(
      UUID id,
      Key key,
      int baselineVersion,
      String storageKey,
      String sha256,
      int byteSize,
      int width,
      int height,
      String browserVersion,
      UUID sourceComparisonId,
      String approvedBy,
      String reason,
      boolean active,
      Instant createdAt) {}

  public record Comparison(
      UUID id,
      UUID runId,
      UUID targetId,
      UUID attemptId,
      Key key,
      String browserVersion,
      UUID baselineId,
      VisualOutcome outcome,
      int width,
      int height,
      Integer diffPixels,
      boolean sizeMismatch,
      double pixelThreshold,
      double maxDiffRatio,
      String currentKey,
      String currentSha256,
      int currentBytes,
      String diffKey,
      VisualReview review,
      String reviewedBy,
      Instant reviewedAt,
      String reviewReason,
      UUID approvedBaselineId,
      Instant createdAt) {}

  /** A new comparison, before the database gives it an id. */
  public record NewComparison(
      AttemptContext context,
      UUID attemptId,
      String caseKey,
      String snapshotName,
      String viewport,
      String browserVersion,
      UUID baselineId,
      VisualOutcome outcome,
      int width,
      int height,
      Integer diffPixels,
      boolean sizeMismatch,
      double pixelThreshold,
      double maxDiffRatio,
      String currentKey,
      String currentSha256,
      int currentBytes,
      String diffKey) {}

  private static final String COMPARISON_COLUMNS =
      """
      c.id, c.project_id, c.run_id, c.target_id, c.attempt_id, c.suite_key, c.case_key,
      c.snapshot_name, c.engine, c.viewport, c.fixture_mode, c.browser_version, c.baseline_id,
      c.outcome, c.width, c.height, c.diff_pixels, c.size_mismatch, c.pixel_threshold,
      c.max_diff_ratio, c.current_key, c.current_sha256, c.current_bytes, c.diff_key, c.review,
      c.reviewed_by, c.reviewed_at, c.review_reason, c.approved_baseline_id, c.created_at
      """;

  private static final String BASELINE_COLUMNS =
      """
      b.id, b.project_id, b.suite_key, b.case_key, b.snapshot_name, b.engine, b.viewport,
      b.fixture_mode, b.baseline_version, b.storage_key, b.sha256, b.byte_size, b.width,
      b.height, b.browser_version, b.source_comparison_id, b.approved_by, b.reason, b.active,
      b.created_at
      """;

  private static final String SAME_KEY =
      """
      b.project_id = :p AND b.suite_key = :suite AND b.case_key = :case
      AND b.snapshot_name = :name AND b.engine = :engine AND b.viewport = :viewport
      AND b.fixture_mode = :fixture
      """;

  private final JdbcClient jdbc;

  public VisualRepository(JdbcClient jdbc) {
    this.jdbc = jdbc;
  }

  public AttemptContext context(UUID attemptId) {
    return jdbc.sql(
            """
            SELECT r.project_id, r.id AS run_id, t.id AS target_id, s.suite_key, t.engine,
                   coalesce(r.fixture_mode, 'NONE') AS fixture_mode
            FROM attempts a
            JOIN run_targets t ON t.id = a.target_id
            JOIN runs r ON r.id = t.run_id
            JOIN suites s ON s.id = r.suite_id
            WHERE a.id = :a
            """)
        .param("a", attemptId)
        .query((rs, i) ->
            new AttemptContext(
                rs.getObject("project_id", UUID.class),
                rs.getObject("run_id", UUID.class),
                rs.getObject("target_id", UUID.class),
                rs.getString("suite_key"),
                Engine.fromWireName(rs.getString("engine")),
                rs.getString("fixture_mode")))
        .single();
  }

  public int countForAttempt(UUID attemptId) {
    return jdbc.sql("SELECT count(*) FROM visual_comparisons WHERE attempt_id = :a")
        .param("a", attemptId)
        .query(Integer.class)
        .single();
  }

  public Optional<Comparison> forCapture(UUID attemptId, String caseKey, String snapshotName) {
    return jdbc.sql(
            "SELECT "
                + COMPARISON_COLUMNS
                + " FROM visual_comparisons c"
                + " WHERE c.attempt_id = :a AND c.case_key = :case AND c.snapshot_name = :name")
        .param("a", attemptId)
        .param("case", caseKey)
        .param("name", snapshotName)
        .query(VisualRepository::comparison)
        .optional();
  }

  public Optional<Baseline> activeBaseline(Key key, boolean forUpdate) {
    return bindKey(
            jdbc.sql(
                "SELECT "
                    + BASELINE_COLUMNS
                    + " FROM visual_baselines b WHERE "
                    + SAME_KEY
                    + " AND b.active"
                    + (forUpdate ? " FOR UPDATE" : "")),
            key)
        .query(VisualRepository::baseline)
        .optional();
  }

  /** Inserts the comparison, or returns empty when a retried upload already made it. */
  public Optional<UUID> insertComparison(NewComparison c) {
    VisualReview review =
        c.outcome() == VisualOutcome.MATCH ? VisualReview.NOT_NEEDED : VisualReview.UNREVIEWED;
    return jdbc.sql(
            """
            INSERT INTO visual_comparisons (project_id, run_id, target_id, attempt_id, suite_key,
              case_key, snapshot_name, engine, viewport, fixture_mode, browser_version, baseline_id,
              outcome, width, height, diff_pixels, size_mismatch, pixel_threshold, max_diff_ratio,
              current_key, current_sha256, current_bytes, diff_key, review)
            VALUES (:p, :run, :target, :attempt, :suite, :case, :name, :engine, :viewport,
              :fixture, :browser, :baseline, :outcome, :w, :h, :diff, :sizeMismatch, :threshold,
              :ratio, :currentKey, :sha, :bytes, :diffKey, :review)
            ON CONFLICT (attempt_id, case_key, snapshot_name) DO NOTHING
            RETURNING id
            """)
        .param("p", c.context().projectId())
        .param("run", c.context().runId())
        .param("target", c.context().targetId())
        .param("attempt", c.attemptId())
        .param("suite", c.context().suiteKey())
        .param("case", c.caseKey())
        .param("name", c.snapshotName())
        .param("engine", c.context().engine().wireName())
        .param("viewport", c.viewport())
        .param("fixture", c.context().fixtureMode())
        .param("browser", c.browserVersion())
        .param("baseline", c.baselineId())
        .param("outcome", c.outcome().name())
        .param("w", c.width())
        .param("h", c.height())
        .param("diff", c.diffPixels())
        .param("sizeMismatch", c.sizeMismatch())
        .param("threshold", BigDecimal.valueOf(c.pixelThreshold()))
        .param("ratio", BigDecimal.valueOf(c.maxDiffRatio()))
        .param("currentKey", c.currentKey())
        .param("sha", c.currentSha256())
        .param("bytes", c.currentBytes())
        .param("diffKey", c.diffKey())
        .param("review", review.name())
        .query(UUID.class)
        .optional();
  }

  public Optional<Comparison> comparison(UUID projectId, UUID id, boolean forUpdate) {
    return jdbc.sql(
            "SELECT "
                + COMPARISON_COLUMNS
                + " FROM visual_comparisons c WHERE c.id = :id AND c.project_id = :p"
                + (forUpdate ? " FOR UPDATE" : ""))
        .param("id", id)
        .param("p", projectId)
        .query(VisualRepository::comparison)
        .optional();
  }

  /** Newest first. Either filter may be null. */
  public List<Comparison> comparisons(UUID projectId, UUID runId, VisualReview review, int limit) {
    return jdbc.sql(
            "SELECT "
                + COMPARISON_COLUMNS
                + " FROM visual_comparisons c WHERE c.project_id = :p"
                + (runId == null ? "" : " AND c.run_id = :run")
                + (review == null ? "" : " AND c.review = :review")
                + " ORDER BY c.created_at DESC, c.id DESC LIMIT :limit")
        .param("p", projectId)
        .param("run", runId)
        .param("review", review == null ? null : review.name())
        .param("limit", limit)
        .query(VisualRepository::comparison)
        .list();
  }

  public Optional<Baseline> baseline(UUID projectId, UUID id) {
    return jdbc.sql(
            "SELECT "
                + BASELINE_COLUMNS
                + " FROM visual_baselines b WHERE b.id = :id AND b.project_id = :p")
        .param("id", id)
        .param("p", projectId)
        .query(VisualRepository::baseline)
        .optional();
  }

  /** Every version for the key, newest first. */
  public List<Baseline> versions(Key key) {
    return bindKey(
            jdbc.sql(
                "SELECT "
                    + BASELINE_COLUMNS
                    + " FROM visual_baselines b WHERE "
                    + SAME_KEY
                    + " ORDER BY b.baseline_version DESC"),
            key)
        .query(VisualRepository::baseline)
        .list();
  }

  public List<Baseline> activeBaselines(UUID projectId, int limit) {
    return jdbc.sql(
            "SELECT "
                + BASELINE_COLUMNS
                + """
                 FROM visual_baselines b WHERE b.project_id = :p AND b.active
                 ORDER BY b.suite_key, b.case_key, b.snapshot_name, b.engine, b.viewport,
                          b.fixture_mode
                 LIMIT :limit
                """)
        .param("p", projectId)
        .param("limit", limit)
        .query(VisualRepository::baseline)
        .list();
  }

  /** Serialises approvals of one key until the transaction ends. */
  public void lockKey(Key key) {
    jdbc.sql("SELECT pg_advisory_xact_lock(hashtextextended(:name, 0))")
        .param("name", key.lockName())
        .query((rs, i) -> 0)
        .single();
  }

  public void deactivate(UUID baselineId) {
    jdbc.sql(
            "UPDATE visual_baselines SET active = false, version = version + 1"
                + " WHERE id = :id AND active")
        .param("id", baselineId)
        .update();
  }

  /** The next version for the comparison's key, made from its captured image. */
  public UUID insertBaseline(Comparison source, String approvedBy, String reason) {
    Key key = source.key();
    return bindKey(
            jdbc.sql(
                """
                INSERT INTO visual_baselines (project_id, suite_key, case_key, snapshot_name,
                  engine, viewport, fixture_mode, baseline_version, storage_key, sha256,
                  byte_size, width, height, browser_version, source_comparison_id, approved_by,
                  reason, active)
                SELECT :p, :suite, :case, :name, :engine, :viewport, :fixture,
                  coalesce(max(b.baseline_version), 0) + 1, :storage, :sha, :bytes, :w, :h,
                  :browser, :source, :by, :reason, true
                FROM visual_baselines b WHERE
                """
                    + SAME_KEY
                    + " RETURNING id"),
            key)
        .param("storage", source.currentKey())
        .param("sha", source.currentSha256())
        .param("bytes", source.currentBytes())
        .param("w", source.width())
        .param("h", source.height())
        .param("browser", source.browserVersion())
        .param("source", source.id())
        .param("by", approvedBy)
        .param("reason", reason)
        .query(UUID.class)
        .single();
  }

  public void review(
      UUID comparisonId, VisualReview review, String by, String reason, UUID approvedBaselineId) {
    jdbc.sql(
            """
            UPDATE visual_comparisons
            SET review = :review, reviewed_by = :by, reviewed_at = now(), review_reason = :reason,
                approved_baseline_id = :baseline, version = version + 1
            WHERE id = :id AND review = 'UNREVIEWED'
            """)
        .param("id", comparisonId)
        .param("review", review.name())
        .param("by", by)
        .param("reason", reason)
        .param("baseline", approvedBaselineId)
        .update();
  }

  private static JdbcClient.StatementSpec bindKey(JdbcClient.StatementSpec spec, Key key) {
    return spec.param("p", key.projectId())
        .param("suite", key.suiteKey())
        .param("case", key.caseKey())
        .param("name", key.snapshotName())
        .param("engine", key.engine().wireName())
        .param("viewport", key.viewport())
        .param("fixture", key.fixtureMode());
  }

  private static Key key(ResultSet rs) throws SQLException {
    return new Key(
        rs.getObject("project_id", UUID.class),
        rs.getString("suite_key"),
        rs.getString("case_key"),
        rs.getString("snapshot_name"),
        Engine.fromWireName(rs.getString("engine")),
        rs.getString("viewport"),
        rs.getString("fixture_mode"));
  }

  private static Comparison comparison(ResultSet rs, int row) throws SQLException {
    var reviewedAt = rs.getTimestamp("reviewed_at");
    return new Comparison(
        rs.getObject("id", UUID.class),
        rs.getObject("run_id", UUID.class),
        rs.getObject("target_id", UUID.class),
        rs.getObject("attempt_id", UUID.class),
        key(rs),
        rs.getString("browser_version"),
        rs.getObject("baseline_id", UUID.class),
        VisualOutcome.valueOf(rs.getString("outcome")),
        rs.getInt("width"),
        rs.getInt("height"),
        rs.getObject("diff_pixels", Integer.class),
        rs.getBoolean("size_mismatch"),
        rs.getBigDecimal("pixel_threshold").doubleValue(),
        rs.getBigDecimal("max_diff_ratio").doubleValue(),
        rs.getString("current_key"),
        rs.getString("current_sha256"),
        rs.getInt("current_bytes"),
        rs.getString("diff_key"),
        VisualReview.valueOf(rs.getString("review")),
        rs.getString("reviewed_by"),
        reviewedAt == null ? null : reviewedAt.toInstant(),
        rs.getString("review_reason"),
        rs.getObject("approved_baseline_id", UUID.class),
        rs.getTimestamp("created_at").toInstant());
  }

  private static Baseline baseline(ResultSet rs, int row) throws SQLException {
    return new Baseline(
        rs.getObject("id", UUID.class),
        key(rs),
        rs.getInt("baseline_version"),
        rs.getString("storage_key"),
        rs.getString("sha256"),
        rs.getInt("byte_size"),
        rs.getInt("width"),
        rs.getInt("height"),
        rs.getString("browser_version"),
        rs.getObject("source_comparison_id", UUID.class),
        rs.getString("approved_by"),
        rs.getString("reason"),
        rs.getBoolean("active"),
        rs.getTimestamp("created_at").toInstant());
  }
}

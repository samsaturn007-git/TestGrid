package dev.testgrid.api.dispatch;

import dev.testgrid.api.domain.SchedulerPolicy;
import dev.testgrid.api.internal.InternalApiProperties;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * Reads the one {@code scheduler_settings} row, creating it from {@link SchedulerProperties} the
 * first time. Seeding on read rather than in a startup runner means a request that arrives before
 * startup finishes still sees a row, and two API instances starting together insert it only once.
 */
@Repository
public class SchedulerSettingsRepository {

  private final JdbcClient jdbc;
  private final SchedulerProperties seed;
  private final int heartbeatIntervalSeconds;

  public SchedulerSettingsRepository(
      JdbcClient jdbc, SchedulerProperties seed, InternalApiProperties internal) {
    this.jdbc = jdbc;
    this.seed = seed;
    this.heartbeatIntervalSeconds = internal.heartbeatIntervalSeconds();
  }

  public SchedulerSettings current() {
    SchedulerSettings settings = find().orElseGet(this::seedAndRead);
    // The heartbeat interval is a worker-side property, so the row's CHECK can't see it.
    if (settings.leaseTtlSeconds() <= heartbeatIntervalSeconds) {
      throw new IllegalStateException(
          "scheduler_settings.lease_ttl_s ("
              + settings.leaseTtlSeconds()
              + ") must be longer than the heartbeat interval ("
              + heartbeatIntervalSeconds
              + " s)");
    }
    return settings;
  }

  private SchedulerSettings seedAndRead() {
    jdbc.sql(
            """
            INSERT INTO scheduler_settings (global_max_sessions, max_attempts, lease_ttl_s)
            VALUES (:cap, :attempts, :ttl)
            ON CONFLICT (id) DO NOTHING
            """)
        .param("cap", seed.globalMaxSessions())
        .param("attempts", seed.maxAttempts())
        .param("ttl", seed.leaseTtlSeconds())
        .update();
    return find().orElseThrow();
  }

  /** The row with its version, for {@code GET /scheduler}; seeds it like {@link #current()}. */
  public Stored stored() {
    current();
    return read("");
  }

  /**
   * The row locked against a concurrent {@code PUT /scheduler}, inside the caller's transaction.
   */
  public Stored lockForUpdate() {
    current();
    return read(" FOR UPDATE");
  }

  /**
   * Writes policy, weight and cap, bumps {@code version}. The caller holds {@link #lockForUpdate}.
   */
  public Stored update(SchedulerPolicy policy, double agingWeight, int globalMaxSessions) {
    jdbc.sql(
            """
            UPDATE scheduler_settings
            SET policy = :policy, aging_weight = :w, global_max_sessions = :cap,
                version = version + 1, updated_at = now()
            """)
        .param("policy", policy.name())
        .param("w", agingWeight)
        .param("cap", globalMaxSessions)
        .update();
    return read("");
  }

  /** {@link SchedulerSettings} plus the bookkeeping {@code PUT /scheduler} reports. */
  public record Stored(SchedulerSettings settings, int version, Instant updatedAt) {}

  private Stored read(String lock) {
    return jdbc.sql(
            """
            SELECT global_max_sessions, policy, aging_weight, max_attempts, lease_ttl_s, version,
                   updated_at
            FROM scheduler_settings
            """
                + lock)
        .query((rs, i) ->
            new Stored(
                settings(rs),
                rs.getInt("version"),
                rs.getObject("updated_at", OffsetDateTime.class).toInstant()))
        .single();
  }

  private static SchedulerSettings settings(ResultSet rs) throws SQLException {
    return new SchedulerSettings(
        rs.getInt("global_max_sessions"),
        SchedulerPolicy.valueOf(rs.getString("policy")),
        rs.getDouble("aging_weight"),
        rs.getInt("max_attempts"),
        rs.getInt("lease_ttl_s"));
  }

  private Optional<SchedulerSettings> find() {
    return jdbc.sql(
            """
            SELECT global_max_sessions, policy, aging_weight, max_attempts, lease_ttl_s
            FROM scheduler_settings
            """)
        .query((rs, i) -> settings(rs))
        .optional();
  }
}

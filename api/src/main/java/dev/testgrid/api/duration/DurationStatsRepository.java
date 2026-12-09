package dev.testgrid.api.duration;

import dev.testgrid.api.domain.Engine;
import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** {@code duration_stats} (contracts §3, PRD-11 FR-1) and the case rows a prediction needs. */
@Repository
public class DurationStatsRepository {

  private final JdbcClient jdbc;

  public DurationStatsRepository(JdbcClient jdbc) {
    this.jdbc = jdbc;
  }

  /**
   * Recomputes p50 and p90 for each case from its last {@code window} PASSED durations in this
   * suite revision on this engine; called in the completion transaction, which already sees its own
   * new results. Cases are visited in key order, so two completions lock rows in the same order.
   * Two concurrent completions of the same case may each miss the other's newest result; the next
   * completion of that case corrects it.
   */
  public void record(String suiteRevision, Engine engine, Collection<String> caseKeys, int window) {
    for (String caseKey : new TreeSet<>(caseKeys)) {
      jdbc.sql(
              """
              INSERT INTO duration_stats AS d
                (suite_revision, case_key, engine, sample_count, p50_ms, p90_ms, updated_at)
              SELECT :rev, :case, :engine, count(*),
                     percentile_disc(0.5) WITHIN GROUP (ORDER BY w.ms),
                     percentile_disc(0.9) WITHIN GROUP (ORDER BY w.ms), now()
              FROM (SELECT c.duration_ms AS ms
                    FROM case_results c
                    JOIN attempts a ON a.id = c.attempt_id
                    JOIN run_targets t ON t.id = a.target_id
                    JOIN runs r ON r.id = t.run_id
                    JOIN suites s ON s.id = r.suite_id
                    WHERE c.case_key = :case AND c.status = 'PASSED'
                      AND s.revision = :rev AND t.engine = :engine
                    ORDER BY c.created_at DESC, c.id DESC
                    LIMIT :window) w
              HAVING count(*) > 0
              ON CONFLICT (suite_revision, case_key, engine) DO UPDATE
                SET sample_count = EXCLUDED.sample_count, p50_ms = EXCLUDED.p50_ms,
                    p90_ms = EXCLUDED.p90_ms, updated_at = now()
              """)
          .param("rev", suiteRevision)
          .param("case", caseKey)
          .param("engine", engine.wireName())
          .param("window", window)
          .update();
    }
  }

  /** p50 per case for one suite revision on one engine. */
  public Map<String, Long> p50s(String suiteRevision, Engine engine) {
    Map<String, Long> out = new LinkedHashMap<>();
    jdbc.sql(
            """
            SELECT case_key, p50_ms FROM duration_stats
            WHERE suite_revision = :rev AND engine = :engine ORDER BY case_key
            """)
        .param("rev", suiteRevision)
        .param("engine", engine.wireName())
        .query((rs, i) -> Map.entry(rs.getString("case_key"), rs.getLong("p50_ms")))
        .list()
        .forEach(e -> out.put(e.getKey(), e.getValue()));
    return out;
  }

  /** The suite's cases, in key order, with the manifest's expectation. */
  /** The suite revision's cases in manifest order (PRD-11: Playwright's order for its spec). */
  public List<DurationModel.CaseInput> cases(UUID suiteId) {
    return jdbc.sql(
            "SELECT case_key, expected_duration_ms FROM test_cases WHERE suite_id = :s"
                + " ORDER BY position NULLS LAST, case_key")
        .param("s", suiteId)
        .query((rs, i) ->
            new DurationModel.CaseInput(
                rs.getString("case_key"), rs.getObject("expected_duration_ms", Integer.class)))
        .list();
  }
}

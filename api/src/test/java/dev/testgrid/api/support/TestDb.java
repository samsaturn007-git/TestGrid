package dev.testgrid.api.support;

import org.springframework.dao.PessimisticLockingFailureException;
import org.springframework.jdbc.core.simple.JdbcClient;

/** Test-only database helpers. */
public final class TestDb {

  private static final int ATTEMPTS = 5;

  private TestDb() {}

  /**
   * Runs a TRUNCATE between tests, retrying when PostgreSQL picks it as a deadlock victim. The
   * metrics poller keeps reading attempts, run_targets and outbox_events in one statement while
   * tests run; its share locks are taken in a different order than TRUNCATE's exclusive ones, so
   * the two can deadlock. The poller's read is short, so a retry after it finishes succeeds.
   */
  public static void truncate(JdbcClient jdbc, String sql) {
    for (int attempt = 1; ; attempt++) {
      try {
        jdbc.sql(sql).update();
        return;
      } catch (PessimisticLockingFailureException e) {
        if (attempt == ATTEMPTS) {
          throw e;
        }
        try {
          Thread.sleep(50L * attempt);
        } catch (InterruptedException interrupted) {
          Thread.currentThread().interrupt();
          throw e;
        }
      }
    }
  }
}

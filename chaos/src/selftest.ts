import { compose, psql, sql } from './stack.ts';
import { snapshot, validate, type InvariantId } from './validate.ts';

// PRD-10 T4: proof that each invariant check can fail. The live database is copied into a
// throwaway database in the same PostgreSQL (`tg_chaos_selftest`), the copy is validated clean,
// then one violation per invariant is planted in the copy and every check must flag its own planted
// row. The copy is dropped at the end. The stack's own database is only read (pg_dump).
// `make chaos-selftest`.

const DB = 'tg_chaos_selftest';

function adminSql(statement: string): void {
  // CREATE / DROP DATABASE can't run inside a transaction: one statement per psql call.
  psql(statement);
}

function copyDatabase(): void {
  adminSql(`DROP DATABASE IF EXISTS ${DB}`);
  adminSql(`CREATE DATABASE ${DB}`);
  const res = compose([
    'exec',
    '-T',
    'postgres',
    'sh',
    '-c',
    `pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" --no-owner | psql -U "$POSTGRES_USER" -d ${DB} -q -v ON_ERROR_STOP=1 >/dev/null`,
  ]);
  if (res.status !== 0) throw new Error(`copying the database failed: ${res.stderr.trim()}`);
}

const one = <T>(rows: T[], what: string): T => {
  const row = rows[0];
  if (!row)
    throw new Error(`the copy has no ${what} to plant a violation in; run a few drills first`);
  return row;
};

function main(): number {
  copyDatabase();
  try {
    const clean = validate(undefined, DB);
    const dirty = clean.filter((r) => !r.ok);
    if (dirty.length) {
      console.log(
        `the copy is not clean before planting: ${dirty.map((r) => r.invariant).join(', ')}`,
      );
      return 1;
    }
    console.log('copy validated clean: I1–I9 hold');
    const before = snapshot(DB);
    const q = <T>(query: string) => sql<T>(query, DB);

    // Distinct runs for each plant, each a single-target run so the plants don't overlap.
    const single = `(SELECT run_id FROM run_targets GROUP BY run_id HAVING count(*) = 1)`;
    const tA = one(
      q<{ target_id: string }>(
        `SELECT target_id FROM attempts WHERE target_id IN (SELECT id FROM run_targets WHERE run_id IN ${single})
         GROUP BY target_id HAVING count(*) >= 2 LIMIT 1`,
      ),
      'target with two attempts',
    ).target_id;
    const used = [tA];
    const notUsed = () => `t.id NOT IN (${used.map((id) => `'${id}'`).join(',')})`;
    const tB = one(
      q<{ id: string; attempt: string }>(
        `SELECT t.id, a.id AS attempt FROM run_targets t JOIN attempts a ON a.target_id = t.id
         WHERE t.run_id IN ${single} AND t.status = 'PASSED' AND t.attempt_count = 1 AND ${notUsed()} LIMIT 1`,
      ),
      'passed single-attempt target',
    );
    used.push(tB.id);
    const aC = one(
      q<{ id: string; target: string }>(
        `SELECT a.id, t.id AS target FROM attempts a JOIN run_targets t ON t.id = a.target_id
         WHERE a.status = 'ABANDONED' AND ${notUsed()} LIMIT 1`,
      ),
      'abandoned attempt',
    );
    used.push(aC.target);
    const runD = one(
      q<{ run_id: string; id: string }>(
        `SELECT t.run_id, t.id FROM run_targets t WHERE t.run_id IN ${single} AND t.status = 'FAILED' AND ${notUsed()} LIMIT 1`,
      ),
      'failed run',
    );
    used.push(runD.id);
    const runF = one(
      q<{ run_id: string; id: string }>(
        `SELECT t.run_id, t.id FROM run_targets t WHERE t.run_id IN ${single} AND t.status = 'PASSED' AND ${notUsed()} LIMIT 1`,
      ),
      'second passed run',
    );
    used.push(runF.id);
    const runG = one(
      q<{ run_id: string }>(
        `SELECT t.run_id FROM run_targets t JOIN quality_evaluations e ON e.run_id = t.run_id
         WHERE t.status = 'INFRA_ERROR' AND t.executor = 'LOCAL' AND t.engine = 'chromium' AND ${notUsed()} LIMIT 1`,
      ),
      'evaluated run with an INFRA_ERROR chromium target',
    ).run_id;
    const finished = one(
      q<{ id: string; target_id: string }>(
        `SELECT e.id, e.target_id FROM run_events e JOIN run_targets t ON t.id = e.target_id
         WHERE e.type = 'TARGET_FINISHED' AND ${notUsed()} LIMIT 1`,
      ),
      'TARGET_FINISHED event',
    );

    psql(
      `SET session_replication_role = replica;  -- the copy only: triggers and FKs off
       DROP INDEX attempts_one_active_per_target;
       -- I1: two active attempts on one target (I5 follows from the cap below).
       UPDATE attempts SET status = 'RUNNING', finished_at = NULL, completion_key = NULL,
         started_at = coalesce(started_at, claimed_at) WHERE target_id = '${tA}';
       UPDATE scheduler_settings SET global_max_sessions = 1;
       -- I2: a target finished twice.
       INSERT INTO run_events (run_id, target_id, attempt_id, type, schema_version, payload, occurred_at)
         SELECT run_id, target_id, attempt_id, type, schema_version, payload, occurred_at
         FROM run_events WHERE id = ${Number(finished.id)};
       -- I3: a gap in attempt numbers.
       UPDATE attempts SET attempt_no = 3 WHERE id = '${tB.attempt}';
       -- I4: case results on an abandoned attempt.
       INSERT INTO case_results (attempt_id, case_key, status, duration_ms, retry_count)
         VALUES ('${aC.id}', 'cart-total', 'PASSED', 1000, 0);
       -- I6: a stored run status the truth table disagrees with.
       UPDATE runs SET status = 'PASSED' WHERE id = '${runD.run_id}';
       -- I7: a dispatch row never published, an hour old.
       INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, schema_version, payload, created_at, next_attempt_at)
         SELECT aggregate_type, aggregate_id, event_type, schema_version, payload, now() - interval '1 hour', now()
         FROM outbox_events WHERE aggregate_id = '${runF.id}' LIMIT 1;
       -- I8: a run still running two hours after it was queued.
       UPDATE runs SET status = 'RUNNING', finished_at = NULL, queued_at = now() - interval '2 hours'
         WHERE id = '${runF.run_id}';
       UPDATE run_targets SET status = 'RUNNING', finished_at = NULL WHERE id = '${runF.id}';
       -- I9: a quality PASS with its required chromium target INFRA_ERROR.
       UPDATE quality_evaluations SET outcome = 'PASS' WHERE run_id = '${runG}';`,
      DB,
    );

    const expected: Record<InvariantId, string> = {
      I1: tA,
      I2: finished.target_id,
      I3: tB.id,
      I4: aC.id,
      I5: '"global_max_sessions":1',
      I6: runD.run_id,
      I7: runF.id,
      I8: runF.run_id,
      I9: runG,
    };
    let ok = true;
    for (const r of validate(before, DB)) {
      const rows = JSON.stringify(r.violatingRows);
      const caught = !r.ok && rows.includes(expected[r.invariant]);
      ok &&= caught;
      console.log(
        `${caught ? '✓' : '✗'} ${r.invariant} ${r.title}: ${r.violatingRows.length} violating row(s)` +
          (caught
            ? ', including the planted one'
            : `; expected ${expected[r.invariant]} in ${rows.slice(0, 200)}`),
      );
    }
    console.log(
      ok
        ? 'chaos-selftest OK: every invariant flagged its planted violation'
        : 'chaos-selftest FAILED',
    );
    return ok ? 0 : 1;
  } finally {
    adminSql(`DROP DATABASE IF EXISTS ${DB}`);
  }
}

try {
  process.exit(main());
} catch (error) {
  console.error(`chaos-selftest: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
}

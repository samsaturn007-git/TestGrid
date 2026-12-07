import { sql } from './stack.ts';

// PRD-10 FR-3: the invariants I1–I9 (ARCHITECTURE §5) checked against the database, before and
// after every drill. Each check returns {invariant, ok, violatingRows}; a violating row names the
// run, target or attempt and what is wrong, so a failure can be traced without rerunning.
// Checked over the whole database, not only the drill's runs (N49): a violation that was already
// there shows up in the "before" check instead of being blamed on the drill.

export type InvariantId = 'I1' | 'I2' | 'I3' | 'I4' | 'I5' | 'I6' | 'I7' | 'I8' | 'I9';

export interface InvariantResult {
  invariant: InvariantId;
  title: string;
  ok: boolean;
  violatingRows: Record<string, unknown>[];
}

/** Terminal statuses as seen at one moment: `run:<id>` / `target:<id>` / `attempt:<id>` → status. */
export type Snapshot = Record<string, string>;

const TERMINAL_TARGET = ['PASSED', 'FAILED', 'TIMED_OUT', 'INFRA_ERROR', 'CANCELLED'];
const TERMINAL_ATTEMPT = [...TERMINAL_TARGET, 'ABANDONED'];
const CLAIM_ONLY = ['CLAIMED', 'RUNNING', 'PASSED', 'FAILED', 'TIMED_OUT'];
const PRIORITY = ['FAILED', 'TIMED_OUT', 'INFRA_ERROR', 'CANCELLED', 'PASSED'];
/** The retry backoff's cap (ARCHITECTURE §6), part of the I8 bound. */
const MAX_BACKOFF_S = 60;
/** I7: the publisher polls every 500 ms and backs off at most 30 s; 2 min is far past both. */
const UNPUBLISHED_GRACE = "interval '2 minutes'";

const list = (values: string[]) => values.map((v) => `'${v}'`).join(', ');

/** Contracts §2.3, the same rule as the API's RunAggregate.of: a pure function. */
export function runAggregate(targets: { status: string; attemptCount: number }[]): string {
  if (targets.length === 0) throw new Error('a run always has at least one target');
  if (!targets.every((t) => TERMINAL_TARGET.includes(t.status))) {
    return targets.some((t) => t.attemptCount > 0 || CLAIM_ONLY.includes(t.status))
      ? 'RUNNING'
      : 'QUEUED';
  }
  return PRIORITY.find((s) => targets.some((t) => t.status === s)) ?? 'PASSED';
}

/** I2's moving part: terminal rows of `before` whose status is different in `after`. */
export function changedTerminals(before: Snapshot, after: Snapshot) {
  return Object.entries(before)
    .filter(([key, status]) => after[key] !== status)
    .map(([key, status]) => ({ row: key, before: status, after: after[key] ?? 'gone' }));
}

export function snapshot(database?: string): Snapshot {
  const rows = sql<{ k: string; s: string }>(
    `SELECT 'run:' || id AS k, status AS s FROM runs WHERE status IN (${list(TERMINAL_TARGET)})
     UNION ALL
     SELECT 'target:' || id, status FROM run_targets WHERE status IN (${list(TERMINAL_TARGET)})
     UNION ALL
     SELECT 'attempt:' || id, status FROM attempts WHERE status IN (${list(TERMINAL_ATTEMPT)})`,
    database,
  );
  return Object.fromEntries(rows.map((r) => [r.k, r.s]));
}

function result(
  invariant: InvariantId,
  title: string,
  violatingRows: Record<string, unknown>[],
): InvariantResult {
  return { invariant, title, ok: violatingRows.length === 0, violatingRows };
}

/** Every invariant, in order. `before` enables I2's comparison; without it I2 checks the log only. */
export function validate(before?: Snapshot, database?: string): InvariantResult[] {
  const q = <T extends Record<string, unknown>>(query: string) => sql<T>(query, database);

  const i1 = q(
    `SELECT target_id, count(*)::int AS active FROM attempts
     WHERE status IN ('CLAIMED', 'RUNNING') GROUP BY target_id HAVING count(*) > 1`,
  );

  const i2 = [
    ...(before ? changedTerminals(before, snapshot(database)) : []),
    ...q(
      `SELECT target_id, count(*)::int AS finished_events FROM run_events
       WHERE type = 'TARGET_FINISHED' GROUP BY target_id HAVING count(*) > 1`,
    ),
    ...q(
      `SELECT run_id, count(*)::int AS finished_events FROM run_events
       WHERE type = 'RUN_FINISHED' GROUP BY run_id HAVING count(*) > 1`,
    ),
    ...q(
      `SELECT 'run' AS kind, id, status, finished_at FROM runs
       WHERE (status IN (${list(TERMINAL_TARGET)})) <> (finished_at IS NOT NULL)
       UNION ALL
       SELECT 'target', id, status, finished_at FROM run_targets
       WHERE (status IN (${list(TERMINAL_TARGET)})) <> (finished_at IS NOT NULL)`,
    ),
  ];

  const i3 = q(
    `SELECT target_id, min(attempt_no) AS first, max(attempt_no) AS last, count(*)::int AS n
     FROM attempts GROUP BY target_id
     HAVING min(attempt_no) <> 1 OR max(attempt_no) <> count(*)`,
  );

  const i4 = [
    ...q(
      `SELECT t.id AS target_id, t.status,
              count(a.id) FILTER (WHERE a.status = t.status)::int AS attempts_with_that_status
       FROM run_targets t LEFT JOIN attempts a ON a.target_id = t.id
       WHERE t.status IN ('PASSED', 'FAILED', 'TIMED_OUT')
       GROUP BY t.id, t.status
       HAVING count(a.id) FILTER (WHERE a.status = t.status) <> 1`,
    ),
    ...q(
      `SELECT a.id AS attempt_id, count(c.id)::int AS case_results FROM attempts a
       JOIN case_results c ON c.attempt_id = a.id
       WHERE a.status = 'ABANDONED' GROUP BY a.id`,
    ),
  ];

  const i5 = q(
    `SELECT (SELECT count(*) FROM attempts WHERE status IN ('CLAIMED', 'RUNNING'))::int AS active,
            s.global_max_sessions
     FROM scheduler_settings s
     WHERE (SELECT count(*) FROM attempts WHERE status IN ('CLAIMED', 'RUNNING'))
           > s.global_max_sessions`,
  );

  const runs = q<{ id: string; status: string; targets: { status: string; n: number }[] }>(
    `SELECT r.id, r.status,
            json_agg(json_build_object('status', t.status, 'n', t.attempt_count)) AS targets
     FROM runs r JOIN run_targets t ON t.run_id = r.id GROUP BY r.id, r.status`,
  );
  const i6 = runs
    .map((r) => ({
      run_id: r.id,
      stored: r.status,
      expected: runAggregate(r.targets.map((t) => ({ status: t.status, attemptCount: t.n }))),
    }))
    .filter((r) => r.stored !== r.expected);

  const i7 = [
    ...q(
      `SELECT id AS outbox_id, aggregate_id AS target_id, created_at, publish_attempts, last_error
       FROM outbox_events
       WHERE published_at IS NULL AND created_at < now() - ${UNPUBLISHED_GRACE}`,
    ),
    ...q(
      `SELECT t.id AS target_id, t.status, t.dispatch_generation
       FROM run_targets t
       WHERE t.dispatched_at IS NOT NULL AND t.finished_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM outbox_events o
           WHERE o.aggregate_id = t.id
             AND (o.payload->>'dispatchGeneration')::int = t.dispatch_generation)`,
    ),
  ];

  // Stricter than I8's wording: a run past its bound fails here even if the stuck-runs operator
  // query would list it; in a drill that is a recovery that did not happen in time.
  const i8 = q(
    `SELECT r.id AS run_id, r.status, r.queued_at,
            max(t.max_attempts * (s.lease_ttl_s + ${MAX_BACKOFF_S}) + su.timeout_ms / 1000)::int
              AS bound_s,
            extract(epoch FROM now() - r.queued_at)::int AS age_s
     FROM runs r JOIN run_targets t ON t.run_id = r.id JOIN suites su ON su.id = r.suite_id
     CROSS JOIN scheduler_settings s
     WHERE r.finished_at IS NULL
     GROUP BY r.id, r.status, r.queued_at
     HAVING extract(epoch FROM now() - r.queued_at)
            > max(t.max_attempts * (s.lease_ttl_s + ${MAX_BACKOFF_S}) + su.timeout_ms / 1000)`,
  );

  const i9 = q(
    `SELECT e.run_id, req AS required_target,
            coalesce((SELECT string_agg(t.status, ',') FROM run_targets t
                      WHERE t.run_id = e.run_id
                        AND lower(t.executor) || ':' || t.engine = req), 'missing') AS target
     FROM quality_evaluations e JOIN quality_policies p ON p.id = e.policy_id
     CROSS JOIN LATERAL jsonb_array_elements_text(p.policy -> 'requiredTargets') AS req
     WHERE e.outcome = 'PASS'
       AND (NOT EXISTS (SELECT 1 FROM run_targets t WHERE t.run_id = e.run_id
                          AND lower(t.executor) || ':' || t.engine = req)
            OR EXISTS (SELECT 1 FROM run_targets t WHERE t.run_id = e.run_id
                         AND lower(t.executor) || ':' || t.engine = req
                         AND t.status = 'INFRA_ERROR'))`,
  );

  return [
    result('I1', 'at most one active attempt per target', i1),
    result('I2', 'terminal statuses never change', i2),
    result('I3', 'attempt numbers are 1..n with no gaps', i3),
    result('I4', 'one attempt carries a P/F/T target status; no results on ABANDONED', i4),
    result('I5', 'active sessions never exceed global_max_sessions', i5),
    result('I6', 'run status equals the truth table of its targets', i6),
    result('I7', 'every dispatch is in the outbox and published', i7),
    result('I8', 'every run finishes within its bound', i8),
    result('I9', 'quality PASS never with a missing or INFRA_ERROR required target', i9),
  ];
}

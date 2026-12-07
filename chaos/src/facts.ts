import { sql } from './stack.ts';

// What the database says about a drill's runs. Ids are UUIDs from the API, checked before they
// are put into SQL, so nothing else can reach a query.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function uuid(id: string): string {
  if (!UUID.test(id)) throw new Error(`not a UUID: ${id}`);
  return id;
}

export interface TargetFact {
  id: string;
  status: string;
  attempt_count: number;
  finished_at: string | null;
}

export interface AttemptFact {
  id: string;
  attempt_no: number;
  status: string;
  error_class: string | null;
  heartbeats: number;
  case_results: number;
  events: string[];
}

export function runStatus(runId: string): { status: string; finished_at: string | null } {
  const row = sql<{ status: string; finished_at: string | null }>(
    `SELECT status, finished_at FROM runs WHERE id = '${uuid(runId)}'`,
  )[0];
  if (!row) throw new Error(`run ${runId} not found`);
  return row;
}

export function targetsOf(runId: string): TargetFact[] {
  return sql<TargetFact>(
    `SELECT id, status, attempt_count, finished_at FROM run_targets
     WHERE run_id = '${uuid(runId)}' ORDER BY target_key`,
  );
}

export function attemptsOf(targetId: string): AttemptFact[] {
  return sql<AttemptFact>(
    `SELECT a.id, a.attempt_no, a.status, a.error_class,
            (SELECT count(*) FROM attempt_heartbeats h WHERE h.attempt_id = a.id)::int AS heartbeats,
            (SELECT count(*) FROM case_results c WHERE c.attempt_id = a.id)::int AS case_results,
            coalesce((SELECT json_agg(e.type ORDER BY e.id) FROM run_events e
                      WHERE e.attempt_id = a.id), '[]'::json) AS events
     FROM attempts a WHERE a.target_id = '${uuid(targetId)}' ORDER BY a.attempt_no`,
  );
}

/** How many events of each type the target has (whole history, attempts included). */
export function eventCounts(targetId: string): Record<string, number> {
  const rows = sql<{ type: string; n: number }>(
    `SELECT type, count(*)::int AS n FROM run_events
     WHERE target_id = '${uuid(targetId)}' GROUP BY type`,
  );
  return Object.fromEntries(rows.map((r) => [r.type, r.n]));
}

export function activeAttempts(targetId: string): number {
  return (
    sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM attempts
       WHERE target_id = '${uuid(targetId)}' AND status IN ('CLAIMED', 'RUNNING')`,
    )[0]?.n ?? 0
  );
}

export function published(targetId: string): boolean {
  return (
    (sql<{ n: number }>(
      `SELECT count(*)::int AS n FROM outbox_events
       WHERE aggregate_id = '${uuid(targetId)}' AND published_at IS NOT NULL`,
    )[0]?.n ?? 0) > 0
  );
}

/**
 * Time to recovery (FR-4): from the run's FAULT_INJECTED marker to the run's finish, both on the
 * database clock. Null until both exist.
 */
export function recoveryMs(runId: string): number | null {
  const row = sql<{ ms: number | null }>(
    `SELECT (extract(epoch FROM r.finished_at - min(e.occurred_at)) * 1000)::int AS ms
     FROM runs r JOIN run_events e ON e.run_id = r.id AND e.type = 'FAULT_INJECTED'
     WHERE r.id = '${uuid(runId)}' GROUP BY r.finished_at`,
  )[0];
  return row?.ms ?? null;
}

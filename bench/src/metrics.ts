// PRD-11 FR-6 (ARCHITECTURE §11): what one benchmark execution measured, computed from the
// database's own timestamps. Pure, so the arithmetic is unit-tested apart from the stack.

/** The CSV columns, exactly as docs/SYSTEM_TEST_MATRIX.md lists them, in order. */
export const CSV_FIELDS = [
  'trial_id',
  'experiment',
  'strategy',
  'sharding_mode',
  'shards',
  'random_seed',
  'workload_mix',
  'suite_revision',
  'worker_cap',
  'engine',
  'data_label',
  'browser_state',
  'host_cpu',
  'host_ram',
  'os',
  'docker_version',
  'playwright_version',
  'queued_at',
  'finished_at',
  'makespan_ms',
  'median_queue_wait_ms',
  'p95_queue_wait_ms',
  'worker_utilization',
  'failures',
  'notes',
] as const;
export type CsvRow = Record<(typeof CSV_FIELDS)[number], string | number>;

/** A measured target: when it was queued, first claimed and finished, and how it ended. */
export interface TargetTimes {
  queuedAt: number;
  firstClaimedAt: number | null;
  finishedAt: number | null;
  status: string;
}

/** A slot held by an attempt, from claim to finish (any attempt, measured or not). */
export interface SlotUse {
  claimedAt: number;
  finishedAt: number | null;
}

/**
 * The nearest-rank percentile (p in 0 … 100) of the values: the smallest value with at least p %
 * of the values at or below it. null for no values. O(n log n).
 */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  if (!(p >= 0 && p <= 100)) throw new Error(`percentile must be 0 … 100, got ${p}`);
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] as number;
}

/** The lower median, as the API's duration model takes it. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)] as number;
}

export interface Measured {
  queuedAt: number;
  finishedAt: number;
  makespanMs: number;
  medianQueueWaitMs: number | null;
  p95QueueWaitMs: number | null;
  /** Busy slot-time over cap × makespan, 0 … 1. */
  utilization: number;
  /** Measured targets that did not end PASSED. */
  failures: number;
}

/**
 * makespan = last finish − first queued; queue wait = first claim − queued, per target;
 * utilization = slot-time in use within [first queued, last finished] ÷ (cap × makespan).
 */
export function measure(
  targets: readonly TargetTimes[],
  slots: readonly SlotUse[],
  cap: number,
): Measured {
  if (targets.length === 0) throw new Error('nothing was measured');
  if (targets.some((t) => t.finishedAt === null))
    throw new Error('a measured target has not finished');
  const queuedAt = Math.min(...targets.map((t) => t.queuedAt));
  const finishedAt = Math.max(...targets.map((t) => t.finishedAt as number));
  const makespanMs = finishedAt - queuedAt;
  const waits = targets
    .filter((t) => t.firstClaimedAt !== null)
    .map((t) => (t.firstClaimedAt as number) - t.queuedAt);
  let busy = 0;
  for (const s of slots) {
    const from = Math.max(s.claimedAt, queuedAt);
    const to = Math.min(s.finishedAt ?? finishedAt, finishedAt);
    if (to > from) busy += to - from;
  }
  return {
    queuedAt,
    finishedAt,
    makespanMs,
    medianQueueWaitMs: median(waits),
    p95QueueWaitMs: percentile(waits, 95),
    utilization: makespanMs > 0 ? Math.min(1, busy / (cap * makespanMs)) : 0,
    failures: targets.filter((t) => t.status !== 'PASSED').length,
  };
}

/** RFC 4180: a field with a comma, quote or line break is quoted, quotes doubled. */
export function csvField(value: string | number | null): string {
  const text = value === null ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function csvLine(values: readonly (string | number | null)[]): string {
  return values.map(csvField).join(',') + '\n';
}

export function csvHeader(): string {
  return csvLine(CSV_FIELDS);
}

export function csvRow(row: CsvRow): string {
  return csvLine(CSV_FIELDS.map((f) => row[f]));
}

/**
 * The order the strategies of a cell run in, trial by trial: forward on odd trials, reversed on
 * even ones (FR-6: alternate the order so neither strategy always goes first).
 */
export function strategyOrder<T>(strategies: readonly T[], trial: number): T[] {
  return trial % 2 === 1 ? [...strategies] : [...strategies].reverse();
}

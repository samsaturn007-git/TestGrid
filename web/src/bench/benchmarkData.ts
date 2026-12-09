// PRD-11 FR-8: the benchmark comparison, computed from the committed raw CSV
// (bench/results/<id>/runs.csv, the fields in docs/SYSTEM_TEST_MATRIX.md). The statistics match
// bench/analyze.py: linear-interpolation quantiles (NumPy's default) and differences paired by
// trial, so the page shows the same numbers as docs/benchmarks/RESULTS.md.

export interface BenchRow {
  trialId: string;
  /** `A` (ordering), `B` (sharding, synthetic) or `B-observed` (sharding, catalog-regression). */
  experiment: string;
  strategy: string;
  /** The mixture for A, the suite for B. */
  mix: string;
  cap: number;
  dataLabel: string;
  makespanMs: number;
  medianWaitMs: number | null;
  failures: number;
}

export type Metric = 'makespanMs' | 'medianWaitMs';

/** RFC 4180: commas, double quotes and "" inside quoted fields; \n or \r\n line ends. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

export function loadRows(text: string): BenchRow[] {
  const [header, ...body] = parseCsv(text);
  if (!header) return [];
  const col = (name: string) => {
    const i = header.indexOf(name);
    if (i < 0) throw new Error(`runs.csv has no ${name} column`);
    return i;
  };
  const c = {
    trialId: col('trial_id'),
    experiment: col('experiment'),
    strategy: col('strategy'),
    mix: col('workload_mix'),
    cap: col('worker_cap'),
    dataLabel: col('data_label'),
    makespan: col('makespan_ms'),
    medianWait: col('median_queue_wait_ms'),
    failures: col('failures'),
  };
  return body
    .filter((r) => r.length === header.length)
    .map((r) => ({
      trialId: r[c.trialId] ?? '',
      experiment: r[c.experiment] ?? '',
      strategy: r[c.strategy] ?? '',
      mix: r[c.mix] ?? '',
      cap: Number(r[c.cap]),
      dataLabel: r[c.dataLabel] ?? '',
      makespanMs: Number(r[c.makespan]),
      medianWaitMs: r[c.medianWait] === '' ? null : Number(r[c.medianWait]),
      failures: Number(r[c.failures]),
    }));
}

/** Linear interpolation between closest ranks (NumPy's default, "type 7"); q in 0 … 1. */
export function quantile(values: number[], q: number): number {
  if (values.length === 0) throw new Error('no values');
  const xs = [...values].sort((a, b) => a - b);
  const pos = (xs.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return xs[lo]! + (xs[hi]! - xs[lo]!) * (pos - lo);
}

export interface CellSummary {
  strategy: string;
  n: number;
  median: number;
  q1: number;
  q3: number;
  min: number;
  max: number;
  failures: number;
}

export interface Paired {
  /** Median of (this strategy − baseline) over the trials both ran. */
  medianDiff: number;
  /** That median as a share of the baseline's median. */
  pct: number;
  faster: number;
  slower: number;
  pairs: number;
}

export interface Panel {
  experiment: string;
  mix: string;
  cap: number;
  dataLabel: string;
  cells: (CellSummary & { comparisons: Comparison[] })[];
}

export interface Comparison {
  /** The strategy this one is compared with, trial by trial. */
  against: string;
  paired: Paired;
}

/** Strategy order within a panel: the baseline first (contracts §2.1 and the runner's order). */
const ORDER = [
  'FIFO',
  'LPT_AGING',
  'NONE',
  'PLAYWRIGHT_NATIVE-2',
  'DURATION_BALANCED-2',
  'PLAYWRIGHT_NATIVE-3',
  'DURATION_BALANCED-3',
];

/**
 * What each strategy is compared with, as in RESULTS.md: LPT_AGING with FIFO; every sharding
 * mode with no sharding, and duration-balanced also with Playwright's split at the same count.
 */
export function baselinesOf(strategy: string): string[] {
  if (strategy === 'LPT_AGING') return ['FIFO'];
  if (strategy === 'FIFO' || strategy === 'NONE') return [];
  const balanced = /^DURATION_BALANCED-(\d)$/.exec(strategy);
  return balanced ? ['NONE', `PLAYWRIGHT_NATIVE-${balanced[1]}`] : ['NONE'];
}

function compare(mine: Map<string, number>, base: Map<string, number>): Paired | null {
  const diffs = [...mine.entries()]
    .filter(([trial]) => base.has(trial))
    .map(([trial, v]) => v - base.get(trial)!);
  if (diffs.length === 0) return null;
  const medianDiff = quantile(diffs, 0.5);
  return {
    medianDiff,
    pct: (100 * medianDiff) / quantile([...base.values()], 0.5),
    faster: diffs.filter((d) => d < 0).length,
    slower: diffs.filter((d) => d > 0).length,
    pairs: diffs.length,
  };
}

function value(row: BenchRow, metric: Metric): number | null {
  return metric === 'makespanMs' ? row.makespanMs : row.medianWaitMs;
}

/** One panel per (experiment, mixture or suite, cap), its strategies in ORDER. */
export function panels(rows: BenchRow[], metric: Metric): Panel[] {
  const byPanel = new Map<string, BenchRow[]>();
  for (const r of rows) {
    const key = `${r.experiment}|${r.mix}|${r.cap}`;
    byPanel.set(key, [...(byPanel.get(key) ?? []), r]);
  }
  return [...byPanel.values()].map((group) => {
    const head = group[0]!;
    const strategies = [...new Set(group.map((r) => r.strategy))].sort(
      (a, b) => rank(a) - rank(b) || a.localeCompare(b),
    );
    const byTrial = (strategy: string) =>
      new Map(
        group
          .filter((r) => r.strategy === strategy && value(r, metric) !== null)
          .map((r) => [r.trialId, value(r, metric)!]),
      );
    const cells = strategies.map((strategy) => {
      const mine = group.filter((r) => r.strategy === strategy);
      const values = mine.map((r) => value(r, metric)).filter((v): v is number => v !== null);
      const comparisons = baselinesOf(strategy)
        .filter((against) => strategies.includes(against))
        .flatMap((against) => {
          const paired = compare(byTrial(strategy), byTrial(against));
          return paired ? [{ against, paired }] : [];
        });
      return {
        strategy,
        n: values.length,
        median: values.length ? quantile(values, 0.5) : NaN,
        q1: values.length ? quantile(values, 0.25) : NaN,
        q3: values.length ? quantile(values, 0.75) : NaN,
        min: values.length ? Math.min(...values) : NaN,
        max: values.length ? Math.max(...values) : NaN,
        failures: mine.reduce((sum, r) => sum + r.failures, 0),
        comparisons,
      };
    });
    return {
      experiment: head.experiment,
      mix: head.mix,
      cap: head.cap,
      dataLabel: head.dataLabel,
      cells,
    };
  });
}

function rank(strategy: string): number {
  const i = ORDER.indexOf(strategy);
  return i < 0 ? ORDER.length : i;
}

/** Round axis ticks from 0: steps of 1, 2 or 5 × 10^k, at most `most` of them past 0. */
export function ticks(max: number, most = 6): number[] {
  if (!(max > 0)) return [0];
  const raw = max / most;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= raw) ?? 10 * power;
  const out: number[] = [];
  for (let t = 0; t <= max + step * 1e-9; t += step) out.push(Number(t.toFixed(10)));
  if (out[out.length - 1]! < max) out.push(Number((out[out.length - 1]! + step).toFixed(10)));
  return out;
}

import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { environment, reportDir } from '../../chaos/src/report.ts';
import { ROOT, dotenv, sql } from '../../chaos/src/stack.ts';
import { snapshot, validate } from '../../chaos/src/validate.ts';
import type { InvariantResult } from '../../chaos/src/validate.ts';
import { waitFor } from '../../chaos/src/wait.ts';
import * as api from './api.ts';
import type { Sharding } from './api.ts';
import { csvHeader, csvLine, csvRow, measure, strategyOrder } from './metrics.ts';
import type { CsvRow, SlotUse, TargetTimes } from './metrics.ts';
import { CLASS_MS, MIXTURES, classSuiteKey, differences } from './workload.ts';
import type { DurationClass, Workload } from './workload.ts';

// PRD-11 FR-6: the benchmark runner (`make bench SEED=42`). It drives the local Compose stack
// through the public API, the way a developer would, and reads the timestamps it measures from
// the database (ARCHITECTURE §11). Every cell runs matched trials: the same seed, the same warm-up,
// and the strategy order alternated trial by trial. The validator's invariants I1–I9 are checked
// around every execution (AC-2). Output: bench/results/<date>/{runs,cases}.csv, invariants.jsonl,
// environment.json.
//
// Experiment A (ordering): FIFO vs LPT_AGING at each cap, per mixture. `cap` gate runs
// (synthetic-m) first take every slot; the N measured runs are queued while the gates hold them,
// so each policy picks from the whole queue rather than from whatever arrived first.
// Experiment B (sharding): synthetic-duration, NONE vs PLAYWRIGHT_NATIVE vs DURATION_BALANCED at
// 2 and 3 shards, cap 3. Observed: the same on the real catalog-regression suite, labelled
// `observed`.

const KNOWN = [
  '--experiment',
  '--seed',
  '--trials',
  '--caps',
  '--mixtures',
  '--aging-weight',
  '--browser-state',
  '--out',
  '--quick',
  '--allow-battery',
] as const;

interface Options {
  experiments: ('A' | 'B' | 'observed')[];
  seed: number;
  trials: number;
  caps: number[];
  mixtures: string[];
  agingWeight: number;
  browserState: 'warm' | 'cold';
  out: string | null;
  quick: boolean;
  allowBattery: boolean;
}

export function parseOptions(argv: string[]): Options {
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (!(KNOWN as readonly string[]).includes(a)) throw new Error(`unknown argument ${a}`);
    if (a === '--quick' || a === '--allow-battery') flags.add(a);
    else {
      const v = argv[++i];
      if (v === undefined) throw new Error(`${a} needs a value`);
      values.set(a, v);
    }
  }
  const quick = flags.has('--quick');
  const list = (name: string, fallback: string) => (values.get(name) ?? fallback).split(',');
  const experiments = list('--experiment', quick ? 'A,B' : 'A,B,observed').flatMap((e) =>
    e === 'all' ? ['A', 'B', 'observed'] : [e],
  );
  for (const e of experiments) {
    if (!['A', 'B', 'observed'].includes(e)) throw new Error(`unknown experiment ${e}`);
  }
  const int = (name: string, fallback: number, min: number, max: number) => {
    const n = Number(values.get(name) ?? fallback);
    if (!Number.isInteger(n) || n < min || n > max)
      throw new Error(`${name} must be ${min} … ${max}`);
    return n;
  };
  const caps = list('--caps', quick ? '2' : '1,2,3').map(Number);
  if (caps.some((c) => !Number.isInteger(c) || c < 1 || c > 3)) throw new Error('--caps are 1 … 3');
  const mixtures = list('--mixtures', quick ? 'heavy-tailed' : Object.keys(MIXTURES).join(','));
  for (const m of mixtures) if (!(m in MIXTURES)) throw new Error(`unknown mixture ${m}`);
  const agingWeight = Number(values.get('--aging-weight') ?? 0.5);
  if (!(agingWeight > 0 && agingWeight <= 1000))
    throw new Error('--aging-weight must be 0 < w ≤ 1000');
  const browserState = values.get('--browser-state') ?? 'warm';
  if (browserState !== 'warm' && browserState !== 'cold')
    throw new Error('--browser-state is warm or cold');
  return {
    experiments: [...new Set(experiments)] as Options['experiments'],
    seed: int('--seed', 42, 0, 2 ** 31 - 1),
    trials: int('--trials', quick ? 1 : 5, 1, 50),
    caps,
    mixtures,
    agingWeight,
    browserState,
    out: values.get('--out') ?? null,
    quick,
    allowBattery: flags.has('--allow-battery'),
  };
}

// ---- the stack ---------------------------------------------------------------------------------

const COMPOSE = ['compose', '-f', 'infra/compose/compose.yaml', '--env-file', '.env'];

/** Compose without the chaos gate: a benchmark never arms fault hooks. */
function compose(args: string[]): void {
  const res = spawnSync('docker', [...COMPOSE, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    timeout: 300_000,
  });
  if (res.status !== 0) throw new Error(`docker compose ${args.join(' ')} failed: ${res.stderr}`);
}

/**
 * Slots of local chromium workers heard from in the last 15 s (heartbeat 10 s). A worker that was
 * just replaced keeps its ACTIVE row until the reaper marks it LOST, so recency, not the state
 * alone, says it is there.
 */
async function liveLocalSlots(): Promise<number> {
  const items = (await api.workers()).items ?? [];
  const fresh = Date.now() - 15_000;
  return items
    .filter(
      (w) =>
        w.executor === 'LOCAL' &&
        w.state === 'ACTIVE' &&
        w.engines.includes('chromium') &&
        Date.parse(w.lastSeenAt) >= fresh,
    )
    .reduce((n, w) => n + w.slots, 0);
}

function runningWorkerContainers(): number {
  const res = spawnSync('docker', [...COMPOSE, 'ps', '--status', 'running', '-q', 'worker'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  if (res.status !== 0) throw new Error(`docker compose ps failed: ${res.stderr}`);
  return res.stdout.split('\n').filter((l) => l.trim() !== '').length;
}

/** At least `slots` single-slot local workers (N59), scaled with Compose, all heard from. */
async function ensureSlots(slots: number): Promise<void> {
  if (runningWorkerContainers() < slots) {
    compose(['up', '-d', '--no-recreate', '--wait', '--scale', `worker=${slots}`, 'worker']);
  }
  await waitFor(
    `${slots} live local worker slots`,
    async () => ((await liveLocalSlots()) >= slots ? true : undefined),
    { timeoutMs: 180_000, intervalMs: 2_000 },
  );
}

/** A cold browser: fresh worker containers (no browser processes, no warm page cache). */
async function coldWorkers(slots: number): Promise<void> {
  compose(['restart', 'worker']);
  await waitFor(
    `${slots} worker slots after a restart`,
    async () => ((await liveLocalSlots()) >= slots ? true : undefined),
    { timeoutMs: 180_000, intervalMs: 2_000 },
  );
}

async function waitIdle(): Promise<void> {
  await waitFor(
    'no queued or running run',
    () =>
      (sql<{ n: number }>(`SELECT count(*) AS n FROM runs WHERE status IN ('QUEUED', 'RUNNING')`)[0]
        ?.n ?? 1) === 0
        ? true
        : undefined,
    { timeoutMs: 30 * 60_000, intervalMs: 2_000 },
  );
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function idList(ids: readonly string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new Error(`not a uuid: ${id}`);
  return ids.map((id) => `'${id}'`).join(', ');
}

async function waitTerminal(runIds: readonly string[], timeoutMs: number): Promise<void> {
  await waitFor(
    `${runIds.length} run(s) to finish`,
    () =>
      (sql<{ n: number }>(
        `SELECT count(*) AS n FROM runs WHERE id IN (${idList(runIds)}) AND finished_at IS NULL`,
      )[0]?.n ?? 1) === 0
        ? true
        : undefined,
    { timeoutMs, intervalMs: 1_000 },
  );
}

function targetTimes(runIds: readonly string[]): (TargetTimes & { runId: string })[] {
  return sql<{
    run_id: string;
    status: string;
    queued_ms: number;
    finished_ms: number | null;
    claimed_ms: number | null;
  }>(
    `SELECT t.run_id, t.status,
            extract(epoch FROM t.queued_at) * 1000 AS queued_ms,
            extract(epoch FROM t.finished_at) * 1000 AS finished_ms,
            (SELECT extract(epoch FROM min(a.claimed_at)) * 1000 FROM attempts a
             WHERE a.target_id = t.id) AS claimed_ms
     FROM run_targets t WHERE t.run_id IN (${idList(runIds)})`,
  ).map((r) => ({
    runId: r.run_id,
    status: r.status,
    queuedAt: Number(r.queued_ms),
    finishedAt: r.finished_ms === null ? null : Number(r.finished_ms),
    firstClaimedAt: r.claimed_ms === null ? null : Number(r.claimed_ms),
  }));
}

function slotUses(runIds: readonly string[]): SlotUse[] {
  return sql<{ claimed_ms: number; finished_ms: number | null }>(
    `SELECT extract(epoch FROM a.claimed_at) * 1000 AS claimed_ms,
            extract(epoch FROM a.finished_at) * 1000 AS finished_ms
     FROM attempts a JOIN run_targets t ON t.id = a.target_id
     WHERE t.run_id IN (${idList(runIds)})`,
  ).map((r) => ({
    claimedAt: Number(r.claimed_ms),
    finishedAt: r.finished_ms === null ? null : Number(r.finished_ms),
  }));
}

/** SCHED-001: each case's outcome on the last attempt of its target. */
function caseOutcomes(
  runIds: readonly string[],
): { runId: string; caseKey: string; status: string }[] {
  return sql<{ run_id: string; case_key: string; status: string }>(
    `SELECT t.run_id, cr.case_key, cr.status
     FROM run_targets t
     JOIN LATERAL (SELECT a.id FROM attempts a WHERE a.target_id = t.id
                   ORDER BY a.attempt_no DESC LIMIT 1) last ON true
     JOIN case_results cr ON cr.attempt_id = last.id
     WHERE t.run_id IN (${idList(runIds)})
     ORDER BY t.run_id, cr.case_key`,
  ).map((r) => ({ runId: r.run_id, caseKey: r.case_key, status: r.status }));
}

// ---- recording ---------------------------------------------------------------------------------

interface Recorder {
  dir: string;
  base: Omit<
    CsvRow,
    | 'trial_id'
    | 'experiment'
    | 'strategy'
    | 'sharding_mode'
    | 'shards'
    | 'workload_mix'
    | 'suite_revision'
    | 'worker_cap'
    | 'data_label'
    | 'queued_at'
    | 'finished_at'
    | 'makespan_ms'
    | 'median_queue_wait_ms'
    | 'p95_queue_wait_ms'
    | 'worker_utilization'
    | 'failures'
    | 'notes'
  >;
  violations: number;
}

function violated(results: InvariantResult[]): string[] {
  return results.filter((r) => !r.ok).map((r) => r.invariant);
}

interface Execution {
  trialId: string;
  experiment: string;
  strategy: string;
  sharding: Sharding;
  mix: string;
  cap: number;
  dataLabel: 'synthetic' | 'observed';
  measured: string[];
  /** Runs that only hold slots (experiment A's gates): counted in utilization, not measured. */
  others: string[];
  revisions: string[];
  notes: string[];
  before: ReturnType<typeof snapshot>;
}

function record(rec: Recorder, e: Execution): void {
  const targets = targetTimes(e.measured);
  const m = measure(targets, slotUses([...e.measured, ...e.others]), e.cap);
  const invariants = validate(e.before);
  const bad = violated(invariants);
  rec.violations += bad.length;
  appendFileSync(
    path.join(rec.dir, 'invariants.jsonl'),
    JSON.stringify({ trialId: e.trialId, strategy: e.strategy, results: invariants }) + '\n',
  );
  const row: CsvRow = {
    ...rec.base,
    trial_id: e.trialId,
    experiment: e.experiment,
    strategy: e.strategy,
    sharding_mode: e.sharding.mode,
    shards: e.sharding.shards,
    workload_mix: e.mix,
    suite_revision: [...new Set(e.revisions)].sort().join(' '),
    worker_cap: e.cap,
    data_label: e.dataLabel,
    queued_at: new Date(m.queuedAt).toISOString(),
    finished_at: new Date(m.finishedAt).toISOString(),
    makespan_ms: Math.round(m.makespanMs),
    median_queue_wait_ms: m.medianQueueWaitMs === null ? '' : Math.round(m.medianQueueWaitMs),
    p95_queue_wait_ms: m.p95QueueWaitMs === null ? '' : Math.round(m.p95QueueWaitMs),
    worker_utilization: m.utilization.toFixed(4),
    failures: m.failures,
    notes: [
      ...e.notes,
      bad.length === 0 ? 'invariants I1-I9 held' : `VIOLATED ${bad.join(' ')}`,
    ].join('; '),
  };
  appendFileSync(path.join(rec.dir, 'runs.csv'), csvRow(row));
  for (const c of caseOutcomes(e.measured)) {
    appendFileSync(
      path.join(rec.dir, 'cases.csv'),
      csvLine([e.trialId, e.strategy, e.measured.indexOf(c.runId), c.caseKey, c.status]),
    );
  }
  console.log(
    `${e.trialId} ${e.strategy}: makespan ${Math.round(m.makespanMs)} ms, median wait ${m.medianQueueWaitMs ?? '–'} ms, ` +
      `utilization ${(m.utilization * 100).toFixed(1)} %, failures ${m.failures}${bad.length ? `, VIOLATED ${bad.join(' ')}` : ''}`,
  );
}

// ---- experiments -------------------------------------------------------------------------------

let keyCounter = 0;
const runKey = (label: string) =>
  `bench-${Date.now().toString(36)}-${(keyCounter++).toString(36)}-${label}`;

async function warmUp(): Promise<void> {
  const run = await api.createRun({
    suiteKey: classSuiteKey('S'),
    sharding: { mode: 'NONE', shards: 1 },
    key: runKey('warmup'),
  });
  await waitTerminal([run.id], 5 * 60_000);
}

const ONE: Sharding = { mode: 'NONE', shards: 1 };

async function experimentA(rec: Recorder, opts: Options, workload: Workload): Promise<void> {
  for (const cap of opts.caps) {
    await ensureSlots(cap);
    for (const mix of opts.mixtures) {
      const classes = workload.mixtures[mix] as DurationClass[];
      const cell = `A-cap${cap}-${mix}`;
      await waitIdle();
      await api.setScheduler(
        { policy: 'FIFO', agingWeight: 0, globalMaxSessions: cap },
        `bench ${cell} warm-up`,
      );
      await warmUp();
      for (let t = 1; t <= opts.trials; t++) {
        for (const policy of strategyOrder(['FIFO', 'LPT_AGING'] as const, t)) {
          await waitIdle();
          if (opts.browserState === 'cold') await coldWorkers(cap);
          const w = policy === 'LPT_AGING' ? opts.agingWeight : 0;
          await api.setScheduler(
            { policy, agingWeight: w, globalMaxSessions: cap },
            `bench ${cell} t${t} ${policy}`,
          );
          const before = snapshot();
          // The gates take every slot, so the measured runs are all queued before any starts.
          const gates: string[] = [];
          for (let g = 0; g < cap; g++) {
            gates.push(
              (
                await api.createRun({
                  suiteKey: classSuiteKey('M'),
                  sharding: ONE,
                  key: runKey('gate'),
                })
              ).id,
            );
          }
          await waitFor(
            'the gates to hold every slot',
            () =>
              (sql<{ n: number }>(
                `SELECT count(*) AS n FROM attempts a JOIN run_targets t ON t.id = a.target_id
               WHERE t.run_id IN (${idList(gates)}) AND a.status = 'RUNNING'`,
              )[0]?.n ?? 0) >= cap
                ? true
                : undefined,
            { timeoutMs: 120_000, intervalMs: 250 },
          );
          const measured: string[] = [];
          const revisions: string[] = [];
          for (const c of classes) {
            const run = await api.createRun({
              suiteKey: classSuiteKey(c),
              sharding: ONE,
              key: runKey(c),
            });
            measured.push(run.id);
            revisions.push(run.suiteRevision);
          }
          const work = classes.reduce((s, c) => s + CLASS_MS[c] + 30_000, 0);
          await waitTerminal([...gates, ...measured], work + 10 * 60_000);
          record(rec, {
            trialId: `${cell}-t${t}`,
            experiment: 'A',
            strategy: policy,
            sharding: ONE,
            mix,
            cap,
            dataLabel: 'synthetic',
            measured,
            others: gates,
            revisions,
            notes: [
              `aging_weight=${w}`,
              `gates=${cap}x${classSuiteKey('M')}`,
              `order=${t % 2 === 1 ? 'forward' : 'reversed'}`,
            ],
            before,
          });
        }
      }
    }
  }
}

const B_STRATEGIES: Sharding[] = [
  { mode: 'NONE', shards: 1 },
  { mode: 'PLAYWRIGHT_NATIVE', shards: 2 },
  { mode: 'DURATION_BALANCED', shards: 2 },
  { mode: 'PLAYWRIGHT_NATIVE', shards: 3 },
  { mode: 'DURATION_BALANCED', shards: 3 },
];

async function experimentB(
  rec: Recorder,
  opts: Options,
  suiteKey: string,
  dataLabel: 'synthetic' | 'observed',
): Promise<void> {
  const cap = 3;
  await ensureSlots(cap);
  await waitIdle();
  const experiment = dataLabel === 'synthetic' ? 'B' : 'B-observed';
  const strategies = opts.quick
    ? B_STRATEGIES.filter((s) => s.shards !== 2)
    : dataLabel === 'observed'
      ? B_STRATEGIES.filter((s) => s.shards !== 2)
      : B_STRATEGIES;
  await api.setScheduler(
    { policy: 'FIFO', agingWeight: 0, globalMaxSessions: cap },
    `bench ${experiment} warm-up`,
  );
  await warmUp();
  for (let t = 1; t <= opts.trials; t++) {
    for (const sharding of strategyOrder(strategies, t)) {
      await waitIdle();
      if (opts.browserState === 'cold') await coldWorkers(cap);
      const strategy = sharding.mode === 'NONE' ? 'NONE' : `${sharding.mode}-${sharding.shards}`;
      const before = snapshot();
      const run = await api.createRun({ suiteKey, sharding, key: runKey(strategy.toLowerCase()) });
      await waitTerminal([run.id], 20 * 60_000);
      record(rec, {
        trialId: `${experiment}-${suiteKey}-t${t}`,
        experiment,
        strategy,
        sharding,
        mix: suiteKey,
        cap,
        dataLabel,
        measured: [run.id],
        others: [],
        revisions: [run.suiteRevision],
        notes: [
          `order=${t % 2 === 1 ? 'forward' : 'reversed'}`,
          ...(dataLabel === 'observed' ? ['playwright workers per session: config default'] : []),
        ],
        before,
      });
    }
  }
}

// ---- main --------------------------------------------------------------------------------------

/**
 * macOS on battery: a closed lid sleeps the Mac whatever caffeinate holds (seen on 2026-12-08,
 * when the first full run froze mid-trial), and power saving changes CPU speed, which biases the
 * timings. False when not on battery or not on macOS.
 */
export function onBattery(pmsetBatt: string): boolean {
  return /Now drawing from 'Battery Power'/.test(pmsetBatt);
}

function powerSource(): string {
  if (process.platform !== 'darwin') return '';
  const res = spawnSync('pmset', ['-g', 'batt'], { encoding: 'utf8' });
  return res.stdout ?? '';
}

async function preflight(opts: Options): Promise<Workload> {
  if (!opts.quick && !opts.allowBattery && onBattery(powerSource())) {
    throw new Error(
      'the Mac is on battery: plug in power and keep the lid open for the whole run (a closed lid sleeps the Mac and freezes Docker; battery saving skews timings). --allow-battery overrides',
    );
  }
  if (dotenv().TESTGRID_PROFILE !== 'local') {
    throw new Error(
      'the benchmark needs TESTGRID_PROFILE=local in .env (PUT /scheduler, fixtures)',
    );
  }
  if (!(await api.capabilities()).fixturesAllowed)
    throw new Error('the API does not allow fixtures');
  const differ = await differences(opts.seed);
  if (differ.length > 0) {
    throw new Error(
      `the committed workload is not seed ${opts.seed}'s: run \`make bench-workload SEED=${opts.seed}\` and rebuild the stack (${differ.join(', ')})`,
    );
  }
  const file = path.join(ROOT, 'bench', 'workloads', `seed-${opts.seed}.json`);
  const workload = JSON.parse(readFileSync(file, 'utf8')) as Workload;
  const known = new Set((await api.suites()).map((s) => s.suiteKey));
  for (const key of [
    'synthetic-s',
    'synthetic-m',
    'synthetic-l',
    'synthetic-xl',
    'synthetic-duration',
  ]) {
    if (!known.has(key))
      throw new Error(`the running API has no suite ${key}: rebuild the stack (make up)`);
  }
  return workload;
}

function playwrightVersion(): string {
  const pkg = JSON.parse(readFileSync(path.join(ROOT, 'worker', 'package.json'), 'utf8')) as {
    dependencies: Record<string, string>;
  };
  return pkg.dependencies['@playwright/test'] ?? '–';
}

async function main(argv: string[]): Promise<number> {
  const opts = parseOptions(argv);
  const workload = await preflight(opts);
  const original = await api.scheduler();
  const date = new Date().toISOString().slice(0, 10);
  const dir = opts.out ?? reportDir(path.join(ROOT, 'bench', 'results'), date).dir;
  if (existsSync(path.join(dir, 'runs.csv'))) throw new Error(`${dir} already has results`);
  mkdirSync(dir, { recursive: true });
  const env = environment(ROOT);
  writeFileSync(
    path.join(dir, 'environment.json'),
    JSON.stringify({ ...env, Playwright: playwrightVersion(), options: opts }, null, 2) + '\n',
  );
  writeFileSync(path.join(dir, 'runs.csv'), csvHeader());
  writeFileSync(
    path.join(dir, 'cases.csv'),
    csvLine(['trial_id', 'strategy', 'run_index', 'case_key', 'status']),
  );
  writeFileSync(path.join(dir, 'invariants.jsonl'), '');
  const rec: Recorder = {
    dir,
    base: {
      random_seed: opts.seed,
      engine: 'chromium',
      browser_state: opts.browserState,
      host_cpu: env.CPU ?? '–',
      host_ram: env.RAM ?? '–',
      os: env.OS ?? '–',
      docker_version: env.Docker ?? '–',
      playwright_version: playwrightVersion(),
    },
    violations: 0,
  };
  console.log(`benchmark → ${path.relative(ROOT, dir)}`);
  try {
    if (opts.experiments.includes('A')) await experimentA(rec, opts, workload);
    if (opts.experiments.includes('B'))
      await experimentB(rec, opts, workload.shardingSuite.suiteKey, 'synthetic');
    if (opts.experiments.includes('observed'))
      await experimentB(rec, opts, 'catalog-regression', 'observed');
  } finally {
    await waitIdle().catch(() => {});
    await api
      .setScheduler(original, 'bench: restore the settings in force before the run')
      .catch((e: unknown) => {
        console.error(`could not restore the scheduler settings: ${String(e)}`);
      });
  }
  if (rec.violations > 0) {
    console.error(`${rec.violations} invariant violation(s): see invariants.jsonl`);
    return 1;
  }
  return 0;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2)).catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : String(e));
    return 2;
  });
}

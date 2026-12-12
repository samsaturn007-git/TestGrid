// PRD-13 FR-2 (REL-001): the reviewer path behind `make demo`. Four scenarios against the running
// Compose stack, through the public API with the local admin token, and no other credentials:
//   1. pass             checkout-smoke on every engine the workers serve, fixture PASS
//   2. product defect   the same suite with PRODUCT_DEFECT: cart-total fails with ASSERTION
//   3. flaky            AUTOMATION_FLAKE on Chromium until case health labels checkout-happy-path
//                       FLAKY and the quarantine list suggests it
//   4. worker kill      SIGKILL the worker mid-test; the reaper abandons attempt 1 and attempt 2
//                       passes on the restarted worker
// Then it prints where to look: the dashboard pages, and Jaeger and Grafana when the obs profile
// is up. Exit 0 only when every scenario matched. Labels that depend on earlier history (case
// health, failure category, compare category) are reported, not failed: a second `make demo` on
// the same database changes them (contracts §8.3, "Known effect").
//
// Usage: node scripts/demo.ts [--only pass,defect,flaky,kill]
// API_URL defaults to http://127.0.0.1:8080; ports come from .env like the Compose file's.

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import type { components } from '../packages/contracts/src/api.ts';
import { adminAuth } from './admin-token.ts';

type Schemas = components['schemas'];
type Run = Schemas['RunResponse'];
type CaseResult = Schemas['CaseResult'];

const ROOT = path.join(import.meta.dirname, '..');
const PROJECT = '00000000-0000-4000-8000-000000000001';
const TERMINAL = new Set(['PASSED', 'FAILED', 'TIMED_OUT', 'INFRA_ERROR', 'CANCELLED']);
const ENGINES = ['chromium', 'firefox', 'webkit'];
// Seeds whose first try gets a late order confirmation and whose retry (seed + 1) doesn't, so
// checkout-happy-path passes only on its retry: FLAKY (worker/suites/support/shop-test.ts and the
// shop's mulberry32). Three runs give a fresh database the 5 observations case health needs.
const FLAKY_SEEDS = [9, 12, 15];
const FLAKY_CASE = 'checkout-happy-path';
const DEFECT_CASE = 'cart-total';

const { values: args } = parseArgs({ options: { only: { type: 'string' } } });
const only = new Set((args.only ?? 'pass,defect,flaky,kill').split(','));

const env = readDotEnv();
const port = (key: string, fallback: number) => Number(process.env[key] ?? env[key] ?? fallback);
const API = process.env.API_URL ?? `http://127.0.0.1:${port('API_PORT', 8080)}`;
const WEB = `http://127.0.0.1:${port('WEB_PORT', 3000)}`;
const JAEGER = `http://127.0.0.1:${port('JAEGER_PORT', 16686)}`;
const GRAFANA = `http://127.0.0.1:${port('GRAFANA_PORT', 3001)}`;
const COMPOSE = ['compose', '-f', 'infra/compose/compose.yaml', '--env-file', '.env'];

interface Check {
  ok: boolean;
  hard: boolean;
  text: string;
}
interface Outcome {
  name: string;
  runIds: string[];
  checks: Check[];
  links: [string, string][];
}

function readDotEnv(): Record<string, string> {
  let text: string;
  try {
    text = readFileSync(path.join(ROOT, '.env'), 'utf8');
  } catch {
    return {};
  }
  const entries = text
    .split('\n')
    .filter((l) => /^[A-Z_]+=/.test(l))
    .map((l): [string, string] => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]);
  return Object.fromEntries(entries);
}

async function api<T>(route: string, body?: unknown): Promise<T> {
  const headers = { 'content-type': 'application/json', ...adminAuth() };
  const res = await fetch(
    `${API}/api/v1${route}`,
    body === undefined ? { headers } : { method: 'POST', headers, body: JSON.stringify(body) },
  );
  const json: unknown = await res.json();
  if (res.status >= 400) {
    const problem = json as Partial<Schemas['Problem']>;
    throw new Error(`${route} → ${res.status} ${problem.type ?? ''} ${problem.detail ?? ''}`);
  }
  return json as T;
}

function docker(...cmd: string[]): string {
  const r = spawnSync('docker', [...COMPOSE, ...cmd], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`docker compose ${cmd.join(' ')}: ${r.stderr.trim()}`);
  return r.stdout.trim();
}

// Only ever called with ids this script read back from the API (UUIDs), never with user input.
function sql(query: string): string {
  const psql = 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1 -c "$1"';
  return docker('exec', '-T', 'postgres', 'sh', '-c', psql, 'sh', query);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const check = (ok: boolean, text: string, hard = true): Check => ({ ok, hard, text });
const runLink = (runId: string): [string, string] => ['run', `${WEB}/runs/${runId}`];
const say = (line: string) => console.log(line);

async function createRun(suiteKey: string, engines: string[], mode: string, seed = 42) {
  const run = await api<Run>(`/projects/${PROJECT}/runs`, {
    suiteKey,
    targets: engines.map((engine) => ({ executor: 'LOCAL', engine })),
    trigger: 'MANUAL',
    idempotencyKey: `demo-${randomUUID()}`,
    fixture: { mode, seed },
  });
  return run.id;
}

async function waitTerminal(runId: string, minutes = 10): Promise<Run> {
  const deadline = Date.now() + minutes * 60_000;
  for (;;) {
    const run = await api<Run>(`/runs/${runId}`);
    if (TERMINAL.has(run.status)) return run;
    if (Date.now() > deadline) throw new Error(`run ${runId} not finished after ${minutes} min`);
    await sleep(1000);
  }
}

async function latestCases(runId: string) {
  const res = await api<Schemas['RunResults']>(`/runs/${runId}/results`);
  return res.targets.map((t) => ({ engine: t.engine, cases: t.attempts[0]?.caseResults ?? [] }));
}

async function servedEngines(): Promise<string[]> {
  const workers = await api<Schemas['WorkersResponse']>('/workers');
  const served = new Set<string>();
  for (const w of workers.items) {
    if (w.state === 'ACTIVE' && w.executor === 'LOCAL') w.engines.forEach((e) => served.add(e));
  }
  return ENGINES.filter((e) => served.has(e));
}

async function scenarioPass(engines: string[]): Promise<Outcome> {
  say(`\n[1/4] pass: checkout-smoke on ${engines.join(', ')}, fixture PASS`);
  const id = await createRun('checkout-smoke', engines, 'PASS');
  const run = await waitTerminal(id);
  const checks = [check(run.status === 'PASSED', `run ${run.status} (want PASSED)`)];
  for (const t of await latestCases(id)) {
    const passed = t.cases.filter((c) => c.status === 'PASSED').length;
    checks.push(check(passed === 6, `${t.engine}: ${passed} of 6 cases PASSED`));
  }
  return { name: 'pass', runIds: [id], checks, links: [runLink(id)] };
}

function defectChecks(engine: string, cases: CaseResult[]): Check[] {
  const cart = cases.find((c) => c.caseKey === DEFECT_CASE);
  const others = cases.filter((c) => c.caseKey !== DEFECT_CASE);
  const broken = others.filter((c) => c.status !== 'PASSED' && c.status !== 'FLAKY');
  const checks = [
    check(
      cart?.status === 'FAILED' && cart.errorClass === 'ASSERTION',
      `${engine}: ${DEFECT_CASE} ${cart?.status ?? 'missing'}/${cart?.errorClass ?? '-'} (want FAILED/ASSERTION)`,
    ),
    check(
      others.length === 5 && broken.length === 0,
      `${engine}: the other ${others.length} cases passed` +
        (broken.length
          ? `, except ${broken.map((c) => `${c.caseKey} ${c.status}`).join(', ')}`
          : ''),
    ),
  ];
  // A real browser flake that passed on its retry is what FLAKY exists to show: reported only.
  for (const c of others.filter((x) => x.status === 'FLAKY')) {
    checks.push(
      check(false, `${engine}: ${c.caseKey} flaked (${c.errorClass}), passed on retry`, false),
    );
  }
  return checks;
}

async function scenarioDefect(engines: string[], greenRunId?: string): Promise<Outcome> {
  say(`\n[2/4] product defect: checkout-smoke on ${engines.join(', ')}, fixture PRODUCT_DEFECT`);
  const id = await createRun('checkout-smoke', engines, 'PRODUCT_DEFECT');
  const run = await waitTerminal(id);
  const checks = [check(run.status === 'FAILED', `run ${run.status} (want FAILED)`)];
  const links: [string, string][] = [runLink(id)];
  let groupId: string | null = null;
  for (const t of await latestCases(id)) {
    checks.push(...defectChecks(t.engine, t.cases));
    groupId ??= t.cases.find((c) => c.caseKey === DEFECT_CASE)?.fingerprintId ?? null;
  }
  if (groupId) {
    const group = await api<Schemas['FailureGroupView']>(`/failure-groups/${groupId}`);
    // R5 (reproduced in ≥ 2 attempts) on a short history; R4 once case health has seen cart-total
    // alternate between pass and fail runs.
    checks.push(
      check(
        group.category === 'PRODUCT_SUSPECTED',
        `failure group ${group.category} by ${group.ruleId} (confidence ${group.confidence}); ` +
          'PRODUCT_SUSPECTED on a fresh history',
        false,
      ),
    );
    links.push(['failure group', `${WEB}/failures/${groupId}`]);
  } else {
    checks.push(check(false, `${DEFECT_CASE} has no failure group`));
  }
  const base = `&base=${greenRunId ?? 'last-green'}`;
  const compare = await api<Schemas['RunComparisonView']>(`/runs/compare?head=${id}${base}`);
  const all = compare.rows.filter((r) => r.caseKey === DEFECT_CASE);
  // Without scenario 1 (--only defect), the last green run may not have run every engine; an
  // engine missing there is NOT_COMPARABLE, which is reported, not failed.
  const rows = all.filter((r) => r.baseStatus != null);
  checks.push(
    check(
      rows.length > 0 && rows.every((r) => r.baseStatus === 'PASSED' && r.headStatus === 'FAILED'),
      `compare with last green: ${DEFECT_CASE} passed in base, failed in head, on ${rows.length} engines`,
    ),
  );
  const missing = all.filter((r) => r.baseStatus == null).map((r) => r.engine);
  if (missing.length) {
    checks.push(check(false, `the last green run did not run ${missing.join(', ')}`, false));
  }
  const categories = [...new Set(rows.map((r) => r.category))].join(', ');
  checks.push(
    check(
      categories === 'NEW_FAILURE',
      `compare category ${categories}; NEW_FAILURE on a fresh history`,
      false,
    ),
  );
  links.push(['compare with last green', `${WEB}/compare?head=${id}${base}`]);
  return { name: 'product defect', runIds: [id], checks, links };
}

async function quarantineState() {
  const q = await api<Schemas['QuarantineList']>(`/projects/${PROJECT}/quarantines`);
  const suggested = q.suggestions.find((s) => s.caseKey === FLAKY_CASE && s.engine === 'chromium');
  const covering = q.items.find(
    (i) =>
      i.state === 'ACTIVE' &&
      i.caseKey === FLAKY_CASE &&
      (i.engine === null || i.engine === undefined || i.engine === 'chromium'),
  );
  return { suggested, covering };
}

async function scenarioFlaky(): Promise<Outcome> {
  say(
    `\n[3/4] flaky: checkout-smoke on chromium, AUTOMATION_FLAKE, seeds ${FLAKY_SEEDS.join(', ')}`,
  );
  const runIds: string[] = [];
  const checks: Check[] = [];
  let state = await quarantineState();
  // Run at least once, and stop as soon as the case is suggested (or already quarantined).
  for (const seed of FLAKY_SEEDS) {
    const id = await createRun('checkout-smoke', ['chromium'], 'AUTOMATION_FLAKE', seed);
    runIds.push(id);
    const run = await waitTerminal(id);
    const c = (await latestCases(id))[0]?.cases.find((x) => x.caseKey === FLAKY_CASE);
    checks.push(
      check(
        run.status === 'PASSED' && c?.status === 'FLAKY' && c.retryCount === 1,
        `seed ${seed}: run ${run.status}, ${FLAKY_CASE} ${c?.status ?? 'missing'} after ${c?.retryCount ?? '?'} retry`,
      ),
    );
    state = await quarantineState();
    if (state.suggested || state.covering) break;
  }
  const history = await api<Schemas['CaseHistoryView']>(
    `/cases/${FLAKY_CASE}/history?suiteKey=checkout-smoke&engine=chromium&limit=5`,
  );
  const health = history.engines[0]?.health;
  checks.push(
    check(
      health?.label === 'FLAKY',
      `case health ${health?.label ?? 'none'}: ${health?.reason ?? '-'} (window ${health?.recentOutcomes ?? '-'})`,
    ),
  );
  const { suggested, covering } = state;
  checks.push(
    check(
      Boolean(suggested ?? covering),
      suggested
        ? `quarantine suggested on chromium: "${suggested.reason}"`
        : covering
          ? `already quarantined until ${covering.expiresAt}, so not suggested again`
          : 'no quarantine suggestion (is the policy autoMode SUGGEST?)',
    ),
  );
  return {
    name: 'flaky',
    runIds,
    checks,
    links: [
      runLink(runIds[runIds.length - 1] ?? ''),
      ['case history', `${WEB}/cases/${FLAKY_CASE}?suiteKey=checkout-smoke`],
      ['quarantine suggestion', `${WEB}/quarantines`],
    ],
  };
}

async function scenarioKill(): Promise<Outcome> {
  say('\n[4/4] worker kill: synthetic-xl (one 30 s test) on chromium; SIGKILL the worker mid-test');
  const id = await createRun('synthetic-xl', ['chromium'], 'PASS');
  const deadline = Date.now() + 120_000;
  let run = await api<Run>(`/runs/${id}`);
  while (run.targets[0]?.status !== 'RUNNING') {
    if (Date.now() > deadline) throw new Error(`run ${id} never reached RUNNING`);
    await sleep(500);
    run = await api<Run>(`/runs/${id}`);
  }
  await sleep(5000);
  say('      target RUNNING; docker compose kill -s SIGKILL worker, then start it again');
  const killedAt = Date.now();
  docker('kill', '-s', 'SIGKILL', 'worker');
  // `start`, not `up`: `up` would recreate the container from .env and drop the engines `make
  // demo` started it with, leaving Firefox and WebKit targets nobody can claim.
  docker('start', 'worker');
  // The worker has no healthcheck; like `up --wait`, wait until the container is running.
  for (let i = 0; docker('ps', '--format', '{{.State}}', 'worker') !== 'running'; i++) {
    if (i > 60) throw new Error('the worker was not running again within 60 s');
    await sleep(1000);
  }
  say(
    '      waiting for the lease to run out, the reaper to abandon attempt 1 and attempt 2 to run',
  );
  let recoveredS: number | null = null;
  for (;;) {
    run = await api<Run>(`/runs/${id}`);
    if (recoveredS === null && (run.targets[0]?.latestAttempt?.attemptNo ?? 0) >= 2) {
      recoveredS = Math.round((Date.now() - killedAt) / 1000);
      say(`      attempt 2 claimed ${recoveredS} s after the kill`);
    }
    if (TERMINAL.has(run.status)) break;
    if (Date.now() - killedAt > 5 * 60_000)
      throw new Error(`run ${id} unfinished 5 min after the kill`);
    await sleep(1000);
  }
  const res = await api<Schemas['RunResults']>(`/runs/${id}/results`);
  const [first, second] = [...(res.targets[0]?.attempts ?? [])].reverse().map((a) => a.attempt);
  const events = sql(
    `SELECT string_agg(type, ' > ' ORDER BY id) FROM run_events WHERE run_id = '${id}'`,
  );
  return {
    name: 'worker kill',
    runIds: [id],
    checks: [
      check(
        first?.status === 'ABANDONED' && first.errorClass === 'LEASE_EXPIRED',
        `attempt 1 ${first?.status}/${first?.errorClass ?? '-'} (want ABANDONED/LEASE_EXPIRED), kept`,
      ),
      check(second?.status === 'PASSED', `attempt 2 ${second?.status ?? 'missing'} (want PASSED)`),
      check(run.status === 'PASSED', `run ${run.status} after the recovery (want PASSED)`),
      check(recoveredS !== null, `attempt 2 claimed ${recoveredS ?? '?'} s after the kill`),
      check(true, `events: ${events}`, false),
    ],
    links: [runLink(id)],
  };
}

async function obsLinks(runIds: string[]): Promise<[string, string][]> {
  const up = await fetch(JAEGER).then(
    (r) => r.ok,
    () => false,
  );
  if (!up) return [];
  const links: [string, string][] = [];
  for (const runId of runIds) {
    const traceId = sql(`SELECT coalesce(traceparent, '') FROM runs WHERE id = '${runId}'`).split(
      '-',
    )[1];
    if (traceId)
      links.push([`Jaeger trace of run ${runId.slice(0, 8)}`, `${JAEGER}/trace/${traceId}`]);
  }
  links.push(['Grafana dashboard', `${GRAFANA}/d/testgrid/testgrid?orgId=1&from=now-30m&to=now`]);
  return links;
}

async function main() {
  const ready = await fetch(`${API}/readyz`).then(
    (r) => r.ok,
    () => false,
  );
  if (!ready) {
    console.error(`demo: the API at ${API} is not ready; run \`make up\` first`);
    process.exit(2);
  }
  const engines = await servedEngines();
  if (engines.length === 0) {
    console.error('demo: no active local worker; is the worker container healthy? (`make ps`)');
    process.exit(2);
  }
  if (engines.length < ENGINES.length) {
    say(
      `note: the workers serve ${engines.join(', ')} only; \`make demo\` starts all three engines`,
    );
  }
  const started = Date.now();
  const outcomes: Outcome[] = [];
  let green: string | undefined;
  if (only.has('pass')) {
    const o = await scenarioPass(engines);
    green = o.runIds[0];
    outcomes.push(o);
  }
  if (only.has('defect')) outcomes.push(await scenarioDefect(engines, green));
  if (only.has('flaky')) outcomes.push(await scenarioFlaky());
  if (only.has('kill')) outcomes.push(await scenarioKill());

  let failed = 0;
  say('\n=== make demo: results ===');
  for (const o of outcomes) {
    const ok = o.checks.every((c) => c.ok || !c.hard);
    if (!ok) failed++;
    say(`\n${ok ? 'PASS' : 'FAIL'}  ${o.name}`);
    for (const c of o.checks) say(`  ${c.ok ? '✓' : c.hard ? '✗' : '!'} ${c.text}`);
    for (const [label, url] of o.links) say(`  → ${label}: ${url}`);
  }
  const obs = await obsLinks(outcomes.slice(0, 2).flatMap((o) => o.runIds));
  say('\nWhere to look');
  say(`  → dashboard: ${WEB}/runs`);
  say(`  → workers: ${WEB}/workers`);
  if (obs.length) for (const [label, url] of obs) say(`  → ${label}: ${url}`);
  else say('  → Jaeger and Grafana: not running; `make demo PROFILE=obs` adds them');
  const seconds = Math.round((Date.now() - started) / 1000);
  say(`\n${outcomes.length - failed} of ${outcomes.length} scenarios matched in ${seconds} s`);
  say('(✓ checked, ✗ failed, ! reported only: it depends on the history already in the database)');
  process.exit(failed === 0 ? 0 : 1);
}

await main();

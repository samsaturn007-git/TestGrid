import path from 'node:path';
import { cancelRun, capabilities, workers } from './api.ts';
import { parseArgs } from './args.ts';
import { DRILLS } from '../drills/index.ts';
import { markerFor, type AnyDrill, type Check, type Context } from './drill.ts';
import { recoveryMs, uuid } from './facts.ts';
import {
  environment,
  reportDir,
  scoreboardMarkdown,
  summarize,
  writeJson,
  writeText,
  type Iteration,
} from './report.ts';
import { dotenv, internal, logsSince, recreateWorker, ROOT, sql, upAndHealthy } from './stack.ts';
import { snapshot, validate, type InvariantResult } from './validate.ts';
import { waitFor } from './wait.ts';

// PRD-10 chaos runner: `node chaos/src/main.ts --drill d01 --repeat 10` (or `make chaos`).
// Local profile only, behind the chaos gate (N46). Between iterations the stack is reset without
// deleting anything (N49): services healthy, faults disarmed, no run active. Invariants I1–I9 are
// checked before and after every iteration (FR-3); the report goes to docs/evidence/chaos (FR-5).

async function preflight(): Promise<void> {
  if (dotenv().TESTGRID_PROFILE !== 'local') {
    throw new Error('chaos needs TESTGRID_PROFILE=local in .env (CONFLICT_REGISTER N46)');
  }
  upAndHealthy();
  if (!(await capabilities()).fixturesAllowed) {
    throw new Error('the API does not allow fixtures: is TESTGRID_PROFILE=local in effect?');
  }
  // With the gate open, an unknown target is "has no published dispatch message"; closed, the
  // hook doesn't exist at all ("not found").
  const probe = internal('/internal/v1/chaos/republish', {
    targetId: '00000000-0000-4000-8000-000000000000',
    copies: 1,
  });
  if (probe.status !== 404 || !JSON.stringify(probe.body).includes('no published dispatch')) {
    throw new Error('the chaos hooks are off: the API needs TESTGRID_CHAOS=enabled');
  }
  const serving = (await workers()).items?.some(
    (w) => w.executor === 'LOCAL' && w.state === 'ACTIVE' && w.engines.includes('chromium'),
  );
  if (!serving) throw new Error('no ACTIVE local worker serves chromium');
}

/** N49: no data is deleted. Leftover chaos runs are cancelled; anything else is waited out. */
async function reset(): Promise<void> {
  upAndHealthy();
  recreateWorker('');
  for (const run of sql<{ id: string }>(
    `SELECT id FROM runs WHERE trigger = 'CHAOS' AND status IN ('QUEUED', 'RUNNING')`,
  )) {
    await cancelRun(run.id);
  }
  await waitFor(
    'no run to be active',
    () =>
      (sql<{ n: number }>(
        `SELECT count(*)::int AS n FROM runs WHERE status IN ('QUEUED', 'RUNNING')`,
      )[0]?.n ?? 0) === 0
        ? true
        : undefined,
    { timeoutMs: 600_000, intervalMs: 2000 },
  );
}

const failed = (r: InvariantResult[]) => r.filter((i) => !i.ok).map((i) => i.invariant);

async function runOnce(drill: AnyDrill, iteration: number, lines: string[]): Promise<Iteration> {
  const started = Date.now();
  const startedAt = new Date(started).toISOString();
  const log = (m: string) => {
    lines.push(`${new Date().toISOString()} ${m}`);
    console.log(`  [${drill.id} #${iteration}] ${m}`);
  };
  const before = snapshot();
  const invariantsBefore = validate();
  if (failed(invariantsBefore).length) {
    log(`invariants already failing before the drill: ${failed(invariantsBefore).join(', ')}`);
  }
  const ctx: Context = { iteration, seed: iteration, log, mark: markerFor(drill.id, iteration) };
  let state: unknown;
  let checks: Check[] = [];
  let error: string | null = null;
  let phase = 'setup';
  try {
    for (const [name, step] of [
      [
        'setup',
        async () => {
          state = (await drill.setup(ctx)) as unknown;
        },
      ],
      ['inject', () => drill.inject(ctx, state)],
      ['wait', () => drill.wait(ctx, state)],
      [
        'validate',
        async () => {
          checks = await drill.validate(ctx, state);
        },
      ],
    ] as const) {
      phase = name;
      log(`${name}…`);
      await step();
    }
  } catch (e) {
    error = `${phase}: ${e instanceof Error ? e.message : String(e)}`;
    log(`error in ${error}`);
  } finally {
    try {
      log('teardown…');
      await drill.teardown(ctx, state);
    } catch (e) {
      error ??= `teardown: ${e instanceof Error ? e.message : String(e)}`;
      log(`error in teardown: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  const after = validate(before);
  const runs = state ? drill.runs(state) : [];
  for (const c of checks) log(`${c.ok ? '✓' : '✗'} ${c.name}: ${c.detail}`);
  for (const i of after) log(`${i.ok ? '✓' : '✗'} ${i.invariant} ${i.title}`);
  return {
    drill: drill.id,
    iteration,
    ok:
      error === null &&
      checks.length > 0 &&
      checks.every((c) => c.ok) &&
      failed(after).length === 0,
    checks,
    before: invariantsBefore,
    after,
    runs,
    recoveryMs: runs.map((id) => {
      try {
        return recoveryMs(id);
      } catch {
        return null;
      }
    }),
    error,
    seconds: Math.round((Date.now() - started) / 1000),
    startedAt,
  };
}

/** Per iteration: the log lines that mention its runs or attempts, and the runs' event timeline. */
function saveIteration(dir: string, r: Iteration, lines: string[]): void {
  const runIds = r.runs.map(uuid);
  const ids = runIds.length
    ? [
        ...runIds,
        ...sql<{ id: string }>(
          `SELECT a.id FROM attempts a JOIN run_targets t ON t.id = a.target_id
           WHERE t.run_id IN (${runIds.map((id) => `'${id}'`).join(',')})`,
        ).map((a) => a.id),
      ]
    : [];
  const mentions = (l: string) => ids.some((id) => l.includes(id));
  const service = (name: string) => {
    try {
      return logsSince(name, r.startedAt)
        .filter(mentions)
        .map((l) => `[${name}] ${l}`);
    } catch {
      return [`[${name}] (logs unavailable)`];
    }
  };
  writeText(
    path.join(dir, 'log.txt'),
    [...lines.map((l) => `[runner] ${l}`), ...service('api'), ...service('worker')].join('\n'),
  );
  writeJson(
    path.join(dir, 'timeline.json'),
    runIds.length
      ? sql(
          `SELECT id, run_id, target_id, attempt_id, type, payload, occurred_at FROM run_events
           WHERE run_id IN (${runIds.map((id) => `'${id}'`).join(',')}) ORDER BY id`,
        )
      : [],
  );
  writeJson(path.join(dir, 'invariants.json'), { before: r.before, after: r.after });
}

async function main(): Promise<number> {
  const args = parseArgs(
    process.argv.slice(2),
    DRILLS.map((d) => d.id),
  );
  if (args.list) {
    for (const d of DRILLS) console.log(`${d.id}\n  fault: ${d.fault}\n  expected: ${d.expected}`);
    return 0;
  }
  await preflight();
  const startedAt = new Date().toISOString();
  const report = reportDir(path.join(ROOT, 'docs', 'evidence', 'chaos'), startedAt.slice(0, 10));
  const results: Iteration[] = [];
  for (const id of args.drills) {
    const drill = DRILLS.find((d) => d.id === id) as AnyDrill;
    console.log(`== ${drill.id}: ${drill.title} (×${args.repeat})`);
    for (let i = 1; i <= args.repeat; i++) {
      await reset();
      const lines: string[] = [];
      const r = await runOnce(drill, i, lines);
      results.push(r);
      saveIteration(
        path.join(report.dir, 'iterations', drill.id, String(i).padStart(2, '0')),
        r,
        lines,
      );
      console.log(
        `  #${i} ${r.ok ? 'PASS' : 'FAIL'} in ${r.seconds} s; recovery ${r.recoveryMs
          .map((ms) => (ms === null ? '-' : `${ms} ms`))
          .join(
            ', ',
          )}${failed(r.after).length ? `; invariants failed: ${failed(r.after).join(', ')}` : ''}${r.error ? `; ${r.error}` : ''}`,
      );
    }
  }
  const summaries = summarize(results);
  const finishedAt = new Date().toISOString();
  const command = `make chaos DRILL=${args.drills.length === DRILLS.length ? 'all' : args.drills.join(',')} REPEAT=${args.repeat}`;
  writeJson(path.join(report.dir, 'results.json'), {
    id: report.id,
    command,
    startedAt,
    finishedAt,
    environment: environment(ROOT),
    summaries,
    iterations: results,
  });
  writeText(
    path.join(report.dir, 'scoreboard.md'),
    scoreboardMarkdown({
      id: report.id,
      command,
      environment: environment(ROOT),
      summaries,
      startedAt,
      finishedAt,
    }),
  );
  console.log('\nscoreboard');
  for (const s of summaries) {
    console.log(
      `  ${s.drill}  ${s.passed}/${s.iterations} passed  invariants ${Object.keys(s.violations).length ? JSON.stringify(s.violations) : 'held'}  max recovery ${s.recoveryMs.max ?? '-'} ms`,
    );
  }
  console.log(`report: ${path.relative(ROOT, report.dir)}`);
  return results.every((r) => r.ok) ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(`chaos: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  },
);

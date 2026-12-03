import { cancelRun, capabilities, workers } from './api.ts';
import { parseArgs } from './args.ts';
import { DRILLS } from '../drills/index.ts';
import { markerFor, type AnyDrill, type Check, type Context } from './drill.ts';
import { recoveryMs } from './facts.ts';
import { dotenv, internal, recreateWorker, sql, upAndHealthy } from './stack.ts';
import { waitFor } from './wait.ts';

// PRD-10 chaos runner: `node chaos/src/main.ts --drill d01 --repeat 10` (or `make chaos`).
// Local profile only, behind the chaos gate (N46). Between iterations the stack is reset without
// deleting anything (N49): services healthy, faults disarmed, no run active.

interface Iteration {
  drill: string;
  iteration: number;
  ok: boolean;
  checks: Check[];
  runs: string[];
  recoveryMs: (number | null)[];
  error: string | null;
  seconds: number;
}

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

async function runOnce(drill: AnyDrill, iteration: number): Promise<Iteration> {
  const started = Date.now();
  const ctx: Context = {
    iteration,
    seed: iteration,
    log: (m) => console.log(`  [${drill.id} #${iteration}] ${m}`),
    mark: markerFor(drill.id, iteration),
  };
  let state: unknown;
  let checks: Check[] = [];
  let error: string | null = null;
  let phase = 'setup';
  try {
    state = await drill.setup(ctx);
    phase = 'inject';
    await drill.inject(ctx, state);
    phase = 'wait';
    await drill.wait(ctx, state);
    phase = 'validate';
    checks = await drill.validate(ctx, state);
  } catch (e) {
    error = `${phase}: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
    try {
      await drill.teardown(ctx, state);
    } catch (e) {
      error ??= `teardown: ${e instanceof Error ? e.message : String(e)}`;
    }
  }
  const runs = state ? drill.runs(state) : [];
  return {
    drill: drill.id,
    iteration,
    ok: error === null && checks.length > 0 && checks.every((c) => c.ok),
    checks,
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
  };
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
  const results: Iteration[] = [];
  for (const id of args.drills) {
    const drill = DRILLS.find((d) => d.id === id) as AnyDrill;
    console.log(`== ${drill.id}: ${drill.title} (×${args.repeat})`);
    for (let i = 1; i <= args.repeat; i++) {
      await reset();
      const r = await runOnce(drill, i);
      results.push(r);
      console.log(
        `  #${i} ${r.ok ? 'PASS' : 'FAIL'} in ${r.seconds} s; recovery ${r.recoveryMs
          .map((ms) => (ms === null ? '-' : `${ms} ms`))
          .join(', ')}${r.error ? `; ${r.error}` : ''}`,
      );
      for (const c of r.checks.filter((c) => !c.ok)) console.log(`     ✗ ${c.name}: ${c.detail}`);
    }
  }
  console.log('\nscoreboard');
  for (const id of args.drills) {
    const rs = results.filter((r) => r.drill === id);
    const times = rs.flatMap((r) => r.recoveryMs).filter((m): m is number => m !== null);
    const max = times.length ? `${Math.max(...times)} ms` : '-';
    console.log(
      `  ${id}  ${rs.filter((r) => r.ok).length}/${rs.length} passed  max recovery ${max}`,
    );
  }
  return results.every((r) => r.ok) ? 0 : 1;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    console.error(`chaos: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(2);
  },
);

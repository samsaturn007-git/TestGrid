import { createRun, readiness, TERMINAL } from '../src/api.ts';
import { check, type Check, type Context } from '../src/drill.ts';
import { attemptsOf, runStatus, targetsOf, type TargetFact } from '../src/facts.ts';
import { containerState, recreateWorker, restartAsync } from '../src/stack.ts';
import { sleep, waitFor } from '../src/wait.ts';

// Shared steps of the drills. Bounds come from the default timings (ARCHITECTURE §6, RUNBOOK §1):
// lease 30 s, heartbeat 10 s, reaper 5 s, first retry backoff 2 s + 20 %, plus the suite itself.

export const SUITE = 'checkout-smoke';
export const ENGINE = 'chromium';

export function newRun(ctx: Context, drill: string, mode: 'PASS' | 'TIMEOUT' | 'PRODUCT_DEFECT') {
  return createRun({
    suiteKey: SUITE,
    engines: [ENGINE],
    mode,
    seed: ctx.seed,
    key: `chaos-${drill}-${ctx.iteration}-${Date.now()}`,
  });
}

export function waitRunTerminal(runId: string, timeoutMs: number) {
  return waitFor(
    `run ${runId} to reach a terminal status`,
    () => {
      const run = runStatus(runId);
      return TERMINAL.includes(run.status) ? run : undefined;
    },
    { timeoutMs, intervalMs: 1000 },
  );
}

export function onlyTarget(runId: string): TargetFact {
  const targets = targetsOf(runId);
  if (targets.length !== 1) throw new Error(`expected one target, found ${targets.length}`);
  return targets[0] as TargetFact;
}

/** Waits until the worker container has exited (a fault point killed it) and returns its state. */
export function waitWorkerExited(timeoutMs: number) {
  return waitFor(
    'the worker to die at its fault point',
    () => {
      const state = containerState('worker');
      return state.startsWith('exited') ? state : undefined;
    },
    { timeoutMs, intervalMs: 500 },
  );
}

/** Teardown: a healthy worker with no fault point armed, whatever the drill left behind. */
export function restoreWorker(armed: boolean): void {
  if (armed || containerState('worker') !== 'running 0') recreateWorker('');
}

/**
 * CHAOS-001 (AC-1): after a killed attempt, the target finished through a replacement attempt
 * (attempt 1 ABANDONED with LEASE_EXPIRED and kept, the last attempt terminal with the target's own
 * status), or ended INFRA_ERROR within its attempt budget. Never an active attempt left over.
 */
export function replacementOrBoundedInfra(target: TargetFact): Check[] {
  const attempts = attemptsOf(target.id);
  const first = attempts[0];
  const last = attempts.at(-1);
  const active = attempts.filter((a) => ['CLAIMED', 'RUNNING'].includes(a.status));
  const replaced = attempts.length >= 2 && last !== undefined && last.status === target.status;
  const boundedInfra =
    target.status === 'INFRA_ERROR' && attempts.length <= 3 && active.length === 0;
  return [
    check(
      'attempt 1 kept as ABANDONED (LEASE_EXPIRED)',
      first?.status === 'ABANDONED' && first.error_class === 'LEASE_EXPIRED',
      first ? `attempt 1 ${first.status} ${first.error_class ?? '-'}` : 'no attempt',
    ),
    check(
      'no case results on the abandoned attempt (I4)',
      (first?.case_results ?? 0) === 0,
      `case results: ${first?.case_results ?? 0}`,
    ),
    check(
      'a replacement attempt decided the target, or it ended INFRA_ERROR within budget',
      TERMINAL.includes(target.status) && (replaced || boundedInfra),
      `target ${target.status}; attempts ` +
        attempts.map((a) => `${a.attempt_no}:${a.status}:${a.error_class ?? '-'}`).join(', '),
    ),
    check('no active attempt left (I1)', active.length === 0, `${active.length} active`),
  ];
}

/**
 * After an outage (D6, D9): the target ended terminal with its last attempt's status, or
 * INFRA_ERROR within budget; any abandoned attempt was abandoned for its lease and has no case
 * results; nothing is left active. Either the lease resumed or it expired honestly.
 */
export function consistentOutcome(target: TargetFact): Check[] {
  const attempts = attemptsOf(target.id);
  const last = attempts.at(-1);
  const abandoned = attempts.filter((a) => a.status === 'ABANDONED');
  const active = attempts.filter((a) => ['CLAIMED', 'RUNNING'].includes(a.status));
  return [
    check(
      "the target is terminal with its last attempt's status (or INFRA_ERROR in budget)",
      TERMINAL.includes(target.status) &&
        (last?.status === target.status ||
          (target.status === 'INFRA_ERROR' && attempts.length <= 3)),
      `target ${target.status}; attempts ` +
        attempts.map((a) => `${a.attempt_no}:${a.status}:${a.error_class ?? '-'}`).join(', '),
    ),
    check(
      'an abandoned attempt lost its lease and kept no results (I4)',
      abandoned.every((a) => a.error_class === 'LEASE_EXPIRED' && a.case_results === 0),
      abandoned
        .map((a) => `${a.attempt_no}:${a.error_class}:${a.case_results} results`)
        .join(', ') || 'none abandoned',
    ),
    check('no active attempt left (I1)', active.length === 0, `${active.length} active`),
  ];
}

/** Waits for the first attempt to run and send a heartbeat (so a lease is live). */
export function waitRunningWithHeartbeat(targetId: string) {
  return waitFor(
    'attempt 1 to run and send a heartbeat',
    () => {
      const first = attemptsOf(targetId)[0];
      return first?.status === 'RUNNING' && first.heartbeats > 0 ? first : undefined;
    },
    { timeoutMs: 60_000, intervalMs: 500 },
  );
}

/**
 * Restarts a service while polling `/readyz` every 250 ms; returns every status seen, then waits
 * until the API is ready again.
 */
export async function restartObservingReadiness(service: string): Promise<number[]> {
  const seen: number[] = [];
  let done = false;
  const poll = (async () => {
    while (!done) {
      seen.push(await readiness());
      await sleep(250);
    }
  })();
  try {
    await restartAsync(service);
    await waitFor(
      'the API to be ready again',
      async () => ((await readiness()) === 200 ? true : undefined),
      { timeoutMs: 180_000, intervalMs: 500 },
    );
  } finally {
    done = true;
    await poll;
  }
  seen.push(await readiness());
  return seen;
}

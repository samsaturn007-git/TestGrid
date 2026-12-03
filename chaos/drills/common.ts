import { createRun, TERMINAL } from '../src/api.ts';
import { check, type Check, type Context } from '../src/drill.ts';
import { attemptsOf, runStatus, targetsOf, type TargetFact } from '../src/facts.ts';
import { containerState, recreateWorker } from '../src/stack.ts';
import { waitFor } from '../src/wait.ts';

// Shared steps of the drills. Bounds come from the default timings (ARCHITECTURE §6, RUNBOOK §1):
// lease 30 s, heartbeat 10 s, reaper 5 s, first retry backoff 2 s + 20 %, plus the suite itself.

export const SUITE = 'checkout-smoke';
export const ENGINE = 'chromium';

export function newRun(ctx: Context, drill: string, mode: 'PASS' | 'TIMEOUT') {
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

import type { Drill } from '../src/drill.ts';
import { check } from '../src/drill.ts';
import { recoveryMs } from '../src/facts.ts';
import { recreateWorker } from '../src/stack.ts';
import {
  newRun,
  onlyTarget,
  replacementOrBoundedInfra,
  restoreWorker,
  waitRunTerminal,
  waitWorkerExited,
} from './common.ts';

// D1: the worker is SIGKILLed right after its claim, before the attempt starts. The fault point
// `after_claim` (PRD-04) makes the worker kill itself at exactly that moment, so the timing is
// the same in every iteration. Bound: lease 30 s from the claim + reaper 5 s + backoff ~2.4 s +
// the replacement attempt (~20 s), with margin.

interface State {
  runId: string;
  targetId: string;
  exit: string;
  armed: boolean;
}

export const d01: Drill<State> = {
  id: 'd01-worker-kill-claimed',
  title: 'Worker killed right after the claim',
  fault: 'SIGKILL right after the claim (TG_FAULT after_claim)',
  expected:
    'attempt 1 ABANDONED (LEASE_EXPIRED) and kept; a replacement attempt reaches a terminal status',
  setup() {
    recreateWorker('after_claim');
    return { runId: '', targetId: '', exit: '', armed: true };
  },
  async inject(ctx, s) {
    const run = await newRun(ctx, this.id, 'PASS');
    s.runId = run.id;
    s.targetId = onlyTarget(run.id).id;
    ctx.mark(s.runId, 'sigkill-after-claim', s.targetId);
  },
  async wait(_ctx, s) {
    s.exit = await waitWorkerExited(60_000);
    recreateWorker('');
    s.armed = false;
    await waitRunTerminal(s.runId, 180_000);
  },
  validate(_ctx, s) {
    return [
      check('the worker died at the claim (SIGKILL)', s.exit === 'exited 137', s.exit),
      ...replacementOrBoundedInfra(onlyTarget(s.runId)),
      check('recovery time recorded', recoveryMs(s.runId) !== null, `${recoveryMs(s.runId)} ms`),
    ];
  },
  teardown(_ctx, s) {
    restoreWorker(s?.armed ?? true);
  },
  runs: (s) => (s.runId ? [s.runId] : []),
};

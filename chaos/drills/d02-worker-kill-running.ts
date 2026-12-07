import type { Drill } from '../src/drill.ts';
import { check } from '../src/drill.ts';
import { attemptsOf, recoveryMs } from '../src/facts.ts';
import { kill, recreateWorker } from '../src/stack.ts';
import { waitFor } from '../src/wait.ts';
import {
  newRun,
  onlyTarget,
  replacementOrBoundedInfra,
  restoreWorker,
  waitRunTerminal,
} from './common.ts';

// D2: the worker is SIGKILLed mid-suite, after the attempt has started and sent a heartbeat. The
// TIMEOUT fixture makes each attempt run ~40 s, so the kill always lands while it runs. The old
// attempt's partial evidence (N50) is the attempt itself with its heartbeats and events; it has
// no case results and no artifacts. Bound: lease 30 s after the last heartbeat + reaper + backoff
// + a full replacement attempt (~45 s), with margin.

interface State {
  runId: string;
  targetId: string;
  heartbeatsAtKill: number;
}

export const d02: Drill<State> = {
  id: 'd02-worker-kill-running',
  title: 'Worker killed mid-suite',
  fault: 'SIGKILL to the worker while the attempt runs (after its first heartbeat)',
  expected:
    'attempt 1 ABANDONED (LEASE_EXPIRED) and kept with its heartbeats and events; a replacement attempt reaches a terminal status',
  async setup(ctx) {
    const run = await newRun(ctx, this.id, 'TIMEOUT');
    const state = { runId: run.id, targetId: onlyTarget(run.id).id, heartbeatsAtKill: 0 };
    await waitFor(
      'attempt 1 to run and send a heartbeat',
      () => {
        const first = attemptsOf(state.targetId)[0];
        return first?.status === 'RUNNING' && first.heartbeats > 0 ? first : undefined;
      },
      { timeoutMs: 60_000, intervalMs: 500 },
    );
    return state;
  },
  inject(ctx, s) {
    s.heartbeatsAtKill = attemptsOf(s.targetId)[0]?.heartbeats ?? 0;
    ctx.mark(s.runId, 'sigkill-mid-suite', s.targetId);
    kill('worker', 'SIGKILL');
  },
  async wait(_ctx, s) {
    recreateWorker('');
    await waitRunTerminal(s.runId, 240_000);
  },
  validate(_ctx, s) {
    const first = attemptsOf(s.targetId)[0];
    const events = first?.events ?? [];
    return [
      ...replacementOrBoundedInfra(onlyTarget(s.runId)),
      check(
        'the abandoned attempt keeps its heartbeats (N50)',
        (first?.heartbeats ?? 0) >= s.heartbeatsAtKill && s.heartbeatsAtKill > 0,
        `${first?.heartbeats ?? 0} heartbeats kept, ${s.heartbeatsAtKill} at the kill`,
      ),
      check(
        'the abandoned attempt keeps its events (N50)',
        ['TARGET_CLAIMED', 'TARGET_STARTED', 'ATTEMPT_ABANDONED'].every((e) => events.includes(e)),
        events.join(', '),
      ),
      check('recovery time recorded', recoveryMs(s.runId) !== null, `${recoveryMs(s.runId)} ms`),
    ];
  },
  teardown() {
    restoreWorker(false);
  },
  runs: (s) => [s.runId],
};

import type { Drill } from '../src/drill.ts';
import { check } from '../src/drill.ts';
import { attemptsOf, eventCounts, recoveryMs, runStatus } from '../src/facts.ts';
import { queueDepth, recreateWorker } from '../src/stack.ts';
import { waitFor } from '../src/wait.ts';
import { newRun, onlyTarget, restoreWorker, waitRunTerminal, waitWorkerExited } from './common.ts';

// D4: the worker completes the attempt, then is SIGKILLed before it acks the message (fault point
// `after_complete_before_ack`, PRD-04). The broker redelivers to the restarted worker, whose claim
// is refused because the target is already terminal, and it acks: no second attempt (CHAOS-002).

const QUEUE = 'tg.targets.chromium';

interface State {
  runId: string;
  targetId: string;
  exit: string;
  statusAtCrash: string;
  armed: boolean;
}

export const d04: Drill<State> = {
  id: 'd04-complete-before-ack-crash',
  title: 'Crash between complete and ack',
  fault:
    'SIGKILL after an accepted completion, before the ack (TG_FAULT after_complete_before_ack)',
  expected: 'the redelivery is acked as terminal; one attempt; the result never changes',
  setup() {
    recreateWorker('after_complete_before_ack');
    return { runId: '', targetId: '', exit: '', statusAtCrash: '', armed: true };
  },
  async inject(ctx, s) {
    const run = await newRun(ctx, this.id, 'PASS');
    s.runId = run.id;
    s.targetId = onlyTarget(run.id).id;
    ctx.mark(s.runId, 'sigkill-before-ack', s.targetId);
  },
  async wait(_ctx, s) {
    s.exit = await waitWorkerExited(120_000);
    s.statusAtCrash = (await waitRunTerminal(s.runId, 10_000)).status;
    recreateWorker('');
    s.armed = false;
    await waitFor(
      'the redelivered message to be acked',
      () => (queueDepth(QUEUE) === 0 ? true : undefined),
      { timeoutMs: 60_000, intervalMs: 1000 },
    );
  },
  validate(_ctx, s) {
    const attempts = attemptsOf(s.targetId);
    const events = eventCounts(s.targetId);
    const now = runStatus(s.runId).status;
    return [
      check('the worker died after completing (SIGKILL)', s.exit === 'exited 137', s.exit),
      check(
        'exactly one attempt (CHAOS-002)',
        attempts.length === 1,
        attempts.map((a) => `${a.attempt_no}:${a.status}`).join(', '),
      ),
      check(
        'the run status never changed after the crash',
        now === s.statusAtCrash,
        `${s.statusAtCrash} at the crash, ${now} now`,
      ),
      check(
        'one claim and one finish event',
        events.TARGET_CLAIMED === 1 && events.TARGET_FINISHED === 1,
        `TARGET_CLAIMED ${events.TARGET_CLAIMED ?? 0}, TARGET_FINISHED ${events.TARGET_FINISHED ?? 0}`,
      ),
      check('no message left on the queue', queueDepth(QUEUE) === 0, QUEUE),
      check('recovery time recorded', recoveryMs(s.runId) !== null, `${recoveryMs(s.runId)} ms`),
    ];
  },
  teardown(_ctx, s) {
    restoreWorker(s?.armed ?? true);
  },
  runs: (s) => (s.runId ? [s.runId] : []),
};

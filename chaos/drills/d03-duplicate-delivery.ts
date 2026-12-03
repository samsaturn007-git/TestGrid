import type { Drill } from '../src/drill.ts';
import { check } from '../src/drill.ts';
import { activeAttempts, attemptsOf, eventCounts, published, recoveryMs } from '../src/facts.ts';
import { internal, queueDepth } from '../src/stack.ts';
import { waitFor } from '../src/wait.ts';
import { newRun, onlyTarget, restoreWorker, waitRunTerminal } from './common.ts';

// D3: the target's dispatch message is delivered four times: the original plus three copies sent
// byte for byte through the chaos republish hook (same messageId and dispatchGeneration), as
// at-least-once delivery can do. The claim protocol must turn them into one attempt and one
// terminal result (CHAOS-002); every copy is acked, none is dead-lettered.

const QUEUE = 'tg.targets.chromium';
const COPIES = 3;

interface State {
  runId: string;
  targetId: string;
  confirmed: number;
}

export const d03: Drill<State> = {
  id: 'd03-duplicate-delivery',
  title: 'Duplicate delivery',
  fault: `the same dispatch message published ${COPIES} more times`,
  expected: 'one attempt, one TARGET_CLAIMED, one terminal result; every copy acked',
  async setup(ctx) {
    const run = await newRun(ctx, this.id, 'PASS');
    const state = { runId: run.id, targetId: onlyTarget(run.id).id, confirmed: 0 };
    await waitFor(
      'the dispatch message to be published',
      () => (published(state.targetId) ? true : undefined),
      { timeoutMs: 30_000, intervalMs: 200 },
    );
    return state;
  },
  inject(ctx, s) {
    ctx.mark(s.runId, `republish-x${COPIES}`, s.targetId);
    const res = internal('/internal/v1/chaos/republish', { targetId: s.targetId, copies: COPIES });
    if (res.status !== 200) throw new Error(`republish answered ${res.status}`);
    s.confirmed = (res.body as { confirmed: number }).confirmed;
  },
  async wait(_ctx, s) {
    await waitRunTerminal(s.runId, 120_000);
    await waitFor(
      'every copy to be consumed and acked',
      () => (queueDepth(QUEUE) === 0 ? true : undefined),
      { timeoutMs: 60_000, intervalMs: 1000 },
    );
  },
  validate(_ctx, s) {
    const target = onlyTarget(s.runId);
    const attempts = attemptsOf(s.targetId);
    const events = eventCounts(s.targetId);
    return [
      check('the broker confirmed every copy', s.confirmed === COPIES, `${s.confirmed}/${COPIES}`),
      check(
        'exactly one attempt (CHAOS-002)',
        attempts.length === 1,
        attempts.map((a) => `${a.attempt_no}:${a.status}`).join(', '),
      ),
      check(
        'one claim and one finish event',
        events.TARGET_CLAIMED === 1 && events.TARGET_FINISHED === 1,
        `TARGET_CLAIMED ${events.TARGET_CLAIMED ?? 0}, TARGET_FINISHED ${events.TARGET_FINISHED ?? 0}`,
      ),
      check(
        "the target status is its one attempt's",
        attempts[0]?.status === target.status,
        `target ${target.status}, attempt ${attempts[0]?.status ?? '-'}`,
      ),
      check('no active attempt left (I1)', activeAttempts(s.targetId) === 0, 'checked'),
      check('no message left on the queue', queueDepth(QUEUE) === 0, QUEUE),
      check('recovery time recorded', recoveryMs(s.runId) !== null, `${recoveryMs(s.runId)} ms`),
    ];
  },
  teardown() {
    restoreWorker(false);
  },
  runs: (s) => [s.runId],
};

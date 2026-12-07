import type { Drill } from '../src/drill.ts';
import { check } from '../src/drill.ts';
import { attemptsOf, recoveryMs, uuid } from '../src/facts.ts';
import { recreateWorker, sql } from '../src/stack.ts';
import { newRun, onlyTarget, restoreWorker, waitRunTerminal } from './common.ts';

// D10: every browser launch really fails (TG_FAULT browser_launch, PRD-07 N27: Playwright looks
// for its browsers in an empty folder). Each attempt must end INFRA_ERROR (BROWSER_LAUNCH), retried
// within budget, and the failure must be classified as the environment, never as a product defect.

interface State {
  runId: string;
  targetId: string;
  armed: boolean;
}

export const d10: Drill<State> = {
  id: 'd10-browser-launch-failure',
  title: 'Browser launch failure',
  fault: 'every browser launch fails (TG_FAULT browser_launch)',
  expected: 'INFRA_ERROR (BROWSER_LAUNCH), never classified as a product defect',
  setup() {
    recreateWorker('browser_launch');
    return { runId: '', targetId: '', armed: true };
  },
  async inject(ctx, s) {
    const run = await newRun(ctx, this.id, 'PASS');
    s.runId = run.id;
    s.targetId = onlyTarget(run.id).id;
    ctx.mark(s.runId, 'browser-launch-fails', s.targetId);
  },
  async wait(_ctx, s) {
    await waitRunTerminal(s.runId, 180_000);
  },
  validate(_ctx, s) {
    const target = onlyTarget(s.runId);
    const attempts = attemptsOf(s.targetId);
    const categories = sql<{ category: string }>(
      `SELECT DISTINCT f.category FROM attempts a JOIN failure_fingerprints f ON f.id = a.fingerprint_id
       WHERE a.target_id = '${uuid(s.targetId)}'`,
    ).map((r) => r.category);
    return [
      check('the target ended INFRA_ERROR', target.status === 'INFRA_ERROR', target.status),
      check(
        'every attempt is INFRA_ERROR (BROWSER_LAUNCH), retried within budget',
        attempts.length >= 1 &&
          attempts.length <= 3 &&
          attempts.every((a) => a.status === 'INFRA_ERROR' && a.error_class === 'BROWSER_LAUNCH'),
        attempts.map((a) => `${a.attempt_no}:${a.status}:${a.error_class ?? '-'}`).join(', '),
      ),
      check(
        'no case result was recorded as a failure',
        attempts.every((a) => a.case_results === 0),
        `${attempts.reduce((n, a) => n + a.case_results, 0)} case results`,
      ),
      check(
        'classified as the environment, never a product defect',
        categories.length > 0 && !categories.includes('PRODUCT_SUSPECTED'),
        categories.join(', ') || 'no failure group',
      ),
      check('recovery time recorded', recoveryMs(s.runId) !== null, `${recoveryMs(s.runId)} ms`),
    ];
  },
  teardown(_ctx, s) {
    restoreWorker(s?.armed ?? true);
  },
  runs: (s) => (s.runId ? [s.runId] : []),
};

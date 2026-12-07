import type { Drill } from '../src/drill.ts';
import { check } from '../src/drill.ts';
import { attemptsOf, recoveryMs, uuid } from '../src/facts.ts';
import { execIn, logsSince, sql } from '../src/stack.ts';
import { newRun, onlyTarget, restoreWorker, waitRunTerminal } from './common.ts';

// D8: the artifact store is made unwritable (its files lose their write bits; the API runs as
// their owner, so it is exactly "the disk refuses"). A PRODUCT_DEFECT run fails a case, so the
// worker tries to upload a screenshot, a trace and the log tail. Every upload must fail without
// touching the result: the case results are recorded, no artifact is recorded (N52: nothing is
// stored, so there is no MISSING row), and the worker logs an ARTIFACT_STORE warning per upload.

const STORE = '/var/lib/testgrid/artifacts';

interface State {
  runId: string;
  targetId: string;
  since: string;
  locked: boolean;
}

function lock(on: boolean) {
  const res = execIn('api', ['chmod', '-R', on ? 'a-w' : 'u+w', STORE]);
  if (res.status !== 0) throw new Error(`chmod ${on ? 'a-w' : 'u+w'} failed: ${res.stderr}`);
}

export const d08: Drill<State> = {
  id: 'd08-artifact-store-down',
  title: 'Artifact store unwritable',
  fault: 'the API artifact store made unwritable during a failing run',
  expected: 'results recorded; no artifact stored; an ARTIFACT_STORE warning per upload',
  setup() {
    return { runId: '', targetId: '', since: new Date().toISOString(), locked: false };
  },
  async inject(ctx, s) {
    lock(true);
    s.locked = true;
    const run = await newRun(ctx, this.id, 'PRODUCT_DEFECT');
    s.runId = run.id;
    s.targetId = onlyTarget(run.id).id;
    ctx.mark(s.runId, 'store-unwritable', s.targetId);
  },
  async wait(_ctx, s) {
    await waitRunTerminal(s.runId, 120_000);
  },
  validate(_ctx, s) {
    const target = onlyTarget(s.runId);
    const attempt = attemptsOf(s.targetId)[0];
    const stored =
      sql<{ n: number }>(
        `SELECT count(*)::int AS n FROM artifacts WHERE attempt_id = '${uuid(attempt?.id ?? s.targetId)}'`,
      )[0]?.n ?? -1;
    const warnings = logsSince('worker', s.since).filter(
      (l) => l.includes('ARTIFACT_STORE') && attempt !== undefined && l.includes(attempt.id),
    );
    return [
      check(
        'the result is recorded as without the fault (FAILED with case results)',
        target.status === 'FAILED' && (attempt?.case_results ?? 0) > 0,
        `target ${target.status}, ${attempt?.case_results ?? 0} case results`,
      ),
      check('no artifact was stored for the attempt (N52)', stored === 0, `${stored} artifacts`),
      check(
        'the worker logged an ARTIFACT_STORE warning for the attempt',
        warnings.length > 0,
        `${warnings.length} warnings`,
      ),
      check('recovery time recorded', recoveryMs(s.runId) !== null, `${recoveryMs(s.runId)} ms`),
    ];
  },
  teardown(_ctx, s) {
    if (s?.locked ?? true) lock(false);
    restoreWorker(false);
  },
  runs: (s) => (s.runId ? [s.runId] : []),
};

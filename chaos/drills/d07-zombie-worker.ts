import type { Drill } from '../src/drill.ts';
import { check } from '../src/drill.ts';
import { attemptsOf, recoveryMs, uuid } from '../src/facts.ts';
import { containers, freeze, logsSince, scaleWorkers, sql } from '../src/stack.ts';
import { waitFor } from '../src/wait.ts';
import { newRun, onlyTarget, restoreWorker, waitRunTerminal } from './common.ts';

// D7: a zombie worker. Two workers run; the one that claimed attempt 1 is frozen (the cgroup
// freezer, `docker pause`: SIGSTOP for every process in the container, since PID 1 is tini) past
// its lease. The reaper abandons attempt 1 and the other worker runs attempt 2. Then the zombie is
// thawed: its next callback for attempt 1 must be refused with 410 and logged with the attempt id,
// and attempt 2 stays authoritative (CHAOS-003).

interface State {
  runId: string;
  targetId: string;
  zombie: string;
  frozen: boolean;
  thawedAt: string;
  attempt1: string;
  rejections: string[];
}

export const d07: Drill<State> = {
  id: 'd07-zombie-worker',
  title: 'Zombie worker',
  fault: 'freeze the worker that holds the lease past its expiry, then thaw it',
  expected:
    "the zombie's late callback is refused with 410 and logged with its attempt id; the newer attempt is authoritative",
  async setup(ctx) {
    scaleWorkers(2);
    const run = await newRun(ctx, this.id, 'TIMEOUT');
    const state: State = {
      runId: run.id,
      targetId: onlyTarget(run.id).id,
      zombie: '',
      frozen: false,
      thawedAt: '',
      attempt1: '',
      rejections: [],
    };
    const first = await waitFor(
      'attempt 1 to run',
      () => {
        const a = attemptsOf(state.targetId)[0];
        return a?.status === 'RUNNING' ? a : undefined;
      },
      { timeoutMs: 60_000, intervalMs: 300 },
    );
    state.attempt1 = first.id;
    return state;
  },
  inject(ctx, s) {
    const worker = attemptWorker(s.attempt1);
    const container = containers('worker').find((c) => worker === `worker-${c.id}`);
    if (!container) throw new Error(`no container for ${worker}`);
    s.zombie = container.id;
    ctx.mark(s.runId, 'freeze-worker', s.targetId);
    freeze(s.zombie, true);
    s.frozen = true;
  },
  async wait(_ctx, s) {
    // Lease (30 s after the last heartbeat) + reaper + backoff, then the other worker claims.
    await waitFor(
      'the reaper to abandon attempt 1 and another worker to claim attempt 2',
      () => {
        const as = attemptsOf(s.targetId);
        return as[0]?.status === 'ABANDONED' && as.length >= 2 ? true : undefined;
      },
      { timeoutMs: 120_000, intervalMs: 1000 },
    );
    s.thawedAt = new Date().toISOString();
    freeze(s.zombie, false);
    s.frozen = false;
    s.rejections = await waitFor(
      "the zombie's late callback to be refused",
      () => {
        const lines = logsSince('api', s.thawedAt).filter(
          (l) => l.includes('rejected late or invalid') && l.includes(s.attempt1),
        );
        return lines.length > 0 ? lines : undefined;
      },
      { timeoutMs: 60_000, intervalMs: 1000 },
    );
    await waitRunTerminal(s.runId, 240_000);
  },
  validate(_ctx, s) {
    const attempts = attemptsOf(s.targetId);
    const target = onlyTarget(s.runId);
    const zombieLog = logsSince('worker', s.thawedAt).filter(
      (l) => l.includes(s.attempt1) && /\b410\b|lease/i.test(l),
    );
    return [
      check(
        "the zombie's late callback was refused and logged with its attempt id (CHAOS-003)",
        s.rejections.length > 0 && s.rejections.every((l) => l.includes('lease')),
        s.rejections[0]?.slice(0, 240) ?? 'none',
      ),
      check(
        'the zombie saw 410 for its attempt',
        zombieLog.length > 0,
        zombieLog[0]?.slice(0, 240) ?? 'no matching worker log line',
      ),
      check(
        'attempt 1 stays ABANDONED (LEASE_EXPIRED); the late callback changed nothing',
        attempts[0]?.status === 'ABANDONED' && attempts[0].error_class === 'LEASE_EXPIRED',
        `attempt 1 ${attempts[0]?.status ?? '-'} ${attempts[0]?.error_class ?? '-'}`,
      ),
      check(
        'the newer attempt is authoritative',
        attempts.length >= 2 && attempts.at(-1)?.status === target.status,
        `target ${target.status}; attempts ${attempts.map((a) => `${a.attempt_no}:${a.status}`).join(', ')}`,
      ),
      check('recovery time recorded', recoveryMs(s.runId) !== null, `${recoveryMs(s.runId)} ms`),
    ];
  },
  teardown(_ctx, s) {
    if (s?.frozen) freeze(s.zombie, false);
    scaleWorkers(1);
    restoreWorker(false);
  },
  runs: (s) => [s.runId],
};

function attemptWorker(attemptId: string): string {
  const row = sql<{ worker_id: string }>(
    `SELECT worker_id FROM attempts WHERE id = '${uuid(attemptId)}'`,
  )[0];
  if (!row) throw new Error(`attempt ${attemptId} has no worker`);
  return row.worker_id;
}

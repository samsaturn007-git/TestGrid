import type { Drill } from '../src/drill.ts';
import { check } from '../src/drill.ts';
import { attemptsOf, recoveryMs } from '../src/facts.ts';
import { sql } from '../src/stack.ts';
import {
  consistentOutcome,
  newRun,
  onlyTarget,
  restartObservingReadiness,
  restoreWorker,
  waitRunningWithHeartbeat,
  waitRunTerminal,
} from './common.ts';

// D6: the API restarts while an attempt runs and heartbeats. The worker's heartbeats and its
// completion fail while the API is down and are retried with backoff; afterwards the lease either
// resumes (heartbeats arrive again and the attempt finishes) or has expired, in which case the
// reaper abandons it honestly and a replacement decides the target.

interface State {
  runId: string;
  targetId: string;
  readiness: number[];
}

export const d06: Drill<State> = {
  id: 'd06-api-restart',
  title: 'API restart during heartbeats',
  fault: 'docker compose restart api while an attempt runs',
  expected: 'workers back off and retry; the lease resumes or expires honestly; the run finishes',
  async setup(ctx) {
    const run = await newRun(ctx, this.id, 'TIMEOUT');
    const state = { runId: run.id, targetId: onlyTarget(run.id).id, readiness: [] as number[] };
    await waitRunningWithHeartbeat(state.targetId);
    return state;
  },
  async inject(ctx, s) {
    ctx.mark(s.runId, 'restart-api', s.targetId);
    s.readiness = await restartObservingReadiness('api');
  },
  async wait(_ctx, s) {
    await waitRunTerminal(s.runId, 300_000);
  },
  validate(_ctx, s) {
    const first = attemptsOf(s.targetId)[0];
    const resumedBeats =
      sql<{ n: number }>(
        `SELECT count(*)::int AS n FROM attempt_heartbeats h
         WHERE h.attempt_id = '${first?.id ?? '00000000-0000-0000-0000-000000000000'}'
           AND h.beat_at > (SELECT min(occurred_at) FROM run_events
                            WHERE run_id = '${s.runId}' AND type = 'FAULT_INJECTED')`,
      )[0]?.n ?? 0;
    const resumed = first?.status !== 'ABANDONED';
    return [
      check(
        'the API was unavailable during the restart, then ready',
        s.readiness.some((c) => c !== 200) && s.readiness.at(-1) === 200,
        `readiness seen: ${[...new Set(s.readiness)].join(', ')}`,
      ),
      ...consistentOutcome(onlyTarget(s.runId)),
      check(
        'the lease resumed (heartbeats after the restart) or expired honestly',
        resumed ? resumedBeats > 0 : first?.error_class === 'LEASE_EXPIRED',
        resumed
          ? `attempt 1 ${first?.status ?? '-'}, ${resumedBeats} heartbeats after the restart`
          : `attempt 1 ABANDONED ${first?.error_class ?? '-'}`,
      ),
      check('recovery time recorded', recoveryMs(s.runId) !== null, `${recoveryMs(s.runId)} ms`),
    ];
  },
  teardown() {
    restoreWorker(false);
  },
  runs: (s) => [s.runId],
};

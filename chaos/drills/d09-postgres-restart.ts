import { spawnSync } from 'node:child_process';
import type { Drill } from '../src/drill.ts';
import { check } from '../src/drill.ts';
import { recoveryMs } from '../src/facts.ts';
import { containerOf } from '../src/stack.ts';
import {
  consistentOutcome,
  newRun,
  onlyTarget,
  restartObservingReadiness,
  restoreWorker,
  waitRunningWithHeartbeat,
  waitRunTerminal,
} from './common.ts';

// D9: PostgreSQL restarts while an attempt runs. Readiness (/readyz, N53) must go DOWN and come
// back; liveness must not, so Docker never restarts the API; and when the run finishes, the
// database holds no contradictory state (the attempt resumed or expired honestly).

interface State {
  runId: string;
  targetId: string;
  readiness: number[];
  apiStartedAt: string;
}

const startedAt = (service: string) =>
  (
    spawnSync('docker', ['inspect', '-f', '{{.State.StartedAt}}', containerOf(service)], {
      encoding: 'utf8',
    }).stdout ?? ''
  ).trim();

export const d09: Drill<State> = {
  id: 'd09-postgres-restart',
  title: 'Database restart mid-run',
  fault: 'docker compose restart postgres while an attempt runs',
  expected: 'API readiness degrades then recovers; no contradictory state; the run finishes',
  async setup(ctx) {
    const run = await newRun(ctx, this.id, 'TIMEOUT');
    const state = {
      runId: run.id,
      targetId: onlyTarget(run.id).id,
      readiness: [] as number[],
      apiStartedAt: startedAt('api'),
    };
    await waitRunningWithHeartbeat(state.targetId);
    return state;
  },
  async inject(ctx, s) {
    ctx.mark(s.runId, 'restart-postgres', s.targetId);
    s.readiness = await restartObservingReadiness('postgres');
  },
  async wait(_ctx, s) {
    await waitRunTerminal(s.runId, 300_000);
  },
  validate(_ctx, s) {
    return [
      check(
        'API readiness went DOWN (503) during the restart, then UP',
        s.readiness.includes(503) && s.readiness.at(-1) === 200,
        `readiness seen: ${[...new Set(s.readiness)].join(', ')}`,
      ),
      check(
        'the API process was never restarted (liveness held)',
        startedAt('api') === s.apiStartedAt,
        `started ${s.apiStartedAt}`,
      ),
      ...consistentOutcome(onlyTarget(s.runId)),
      check('recovery time recorded', recoveryMs(s.runId) !== null, `${recoveryMs(s.runId)} ms`),
    ];
  },
  teardown() {
    restoreWorker(false);
  },
  runs: (s) => [s.runId],
};

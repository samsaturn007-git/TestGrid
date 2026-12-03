import type { Drill } from '../src/drill.ts';
import { check } from '../src/drill.ts';
import { activeAttempts, attemptsOf, recoveryMs, targetsOf } from '../src/facts.ts';
import { restart, upAndHealthy } from '../src/stack.ts';
import { waitFor } from '../src/wait.ts';
import { newRun, onlyTarget, restoreWorker, waitRunTerminal } from './common.ts';
import { sql } from '../src/stack.ts';

// D5: RabbitMQ restarts while one run is RUNNING and a second waits behind it. Quorum queues and
// persistent messages survive; the outbox re-sends anything not confirmed; the worker reconnects
// with backoff. No committed target may be lost: both runs must finish. Bound: the restart, the
// worker's reconnect backoff (≤ 30 s) and both suites, with the dispatch timeout (5 min) as the
// last resort for a lost message.

interface State {
  runIds: string[];
}

export const d05: Drill<State> = {
  id: 'd05-broker-restart',
  title: 'Broker restart mid-run',
  fault: 'docker compose restart rabbitmq while a run is RUNNING and another is queued',
  expected: 'no committed target lost; every run reaches a terminal status',
  async setup(ctx) {
    const first = await newRun(ctx, this.id, 'TIMEOUT');
    const second = await newRun({ ...ctx, iteration: ctx.iteration }, this.id + '-b', 'PASS');
    const targetId = onlyTarget(first.id).id;
    await waitFor(
      'the first run to be RUNNING',
      () => (attemptsOf(targetId)[0]?.status === 'RUNNING' ? true : undefined),
      { timeoutMs: 60_000, intervalMs: 500 },
    );
    return { runIds: [first.id, second.id] };
  },
  inject(ctx, s) {
    for (const runId of s.runIds) ctx.mark(runId, 'restart-rabbitmq');
    restart('rabbitmq');
  },
  async wait(_ctx, s) {
    upAndHealthy();
    for (const runId of s.runIds) await waitRunTerminal(runId, 420_000);
  },
  validate(_ctx, s) {
    const targets = s.runIds.flatMap((runId) => targetsOf(runId));
    const unpublished =
      sql<{ n: number }>(
        `SELECT count(*)::int AS n FROM outbox_events o JOIN run_targets t ON t.id = o.aggregate_id
         WHERE t.run_id IN (${s.runIds.map((id) => `'${id}'`).join(',')}) AND o.published_at IS NULL`,
      )[0]?.n ?? 0;
    return [
      check(
        'every target reached a terminal status (none lost)',
        targets.every((t) => t.finished_at !== null),
        targets.map((t) => t.status).join(', '),
      ),
      check(
        "each target's status is its last attempt's",
        targets.every((t) => attemptsOf(t.id).at(-1)?.status === t.status),
        targets
          .map(
            (t) =>
              `${t.status}<-${attemptsOf(t.id)
                .map((a) => a.status)
                .join('/')}`,
          )
          .join(', '),
      ),
      check(
        'no active attempt left (I1)',
        targets.every((t) => activeAttempts(t.id) === 0),
        'checked',
      ),
      check('every dispatch row published (I7)', unpublished === 0, `${unpublished} unpublished`),
      check(
        'recovery time recorded',
        s.runIds.every((id) => recoveryMs(id) !== null),
        s.runIds.map((id) => `${recoveryMs(id)} ms`).join(', '),
      ),
    ];
  },
  teardown() {
    upAndHealthy();
    restoreWorker(false);
  },
  runs: (s) => s.runIds,
};

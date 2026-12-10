// PRD-12 FR-7: SSE fan-out. CLIENTS subscribers open the event stream of one live run at the same
// time and keep it open until the server's stream timeout (TESTGRID_SSE_TIMEOUT_MS, set short by
// load/run-baseline.sh) ends the response; k6 then has each subscriber's whole stream. Every
// subscriber must have answered 200 and received the run's RUN_FINISHED, and all of them must
// have seen the same events after their RESYNC (no subscriber missed one).
import http from 'k6/http';
import { check } from 'k6';
import { Counter, Trend } from 'k6/metrics';
import exec from 'k6/execution';

const API = __ENV.API_URL || 'http://api:8080';
const PROJECT = '00000000-0000-4000-8000-000000000001';
const AUTH = { Authorization: `Bearer ${__ENV.TESTGRID_ADMIN_TOKEN}` };
const CLIENTS = Number(__ENV.CLIENTS || 100);

const eventsReceived = new Trend('sse_events_received');
const finished = new Counter('sse_clients_saw_run_finished');
const firstByte = new Trend('sse_time_to_first_byte', true);

export const options = {
  setupTimeout: '30s',
  scenarios: {
    fanout: {
      executor: 'per-vu-iterations',
      vus: CLIENTS,
      iterations: 1,
      maxDuration: '3m',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    sse_clients_saw_run_finished: [`count>=${CLIENTS}`],
  },
  summaryTrendStats: ['min', 'med', 'avg', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

// One real run (checkout-smoke on Chromium, about 15 s), so the events arrive while every
// subscriber is connected.
export function setup() {
  const res = http.post(
    `${API}/api/v1/projects/${PROJECT}/runs`,
    JSON.stringify({
      suiteKey: 'checkout-smoke',
      targets: [{ executor: 'LOCAL', engine: 'chromium' }],
      trigger: 'MANUAL',
      idempotencyKey: `sse-fanout-${Date.now()}`,
    }),
    { headers: { ...AUTH, 'Content-Type': 'application/json' } },
  );
  if (res.status !== 202) throw new Error(`run not created: ${res.status}`);
  return { runId: res.json('id') };
}

export default function (data) {
  const res = http.get(`${API}/api/v1/runs/${data.runId}/events`, {
    headers: { ...AUTH, Accept: 'text/event-stream' },
    timeout: '120s',
    tags: { name: 'GET /runs/{id}/events' },
  });
  firstByte.add(res.timings.waiting);
  const ids = [];
  let sawFinished = false;
  // Spring writes `id:5` and `event:TYPE` (no space after the colon); the SSE format allows both.
  for (const block of (res.body || '').split(/\r?\n\r?\n/)) {
    const id = /^id: ?(\d+)\r?$/m.exec(block);
    const type = /^event: ?([A-Z_]+)\r?$/m.exec(block);
    if (!id || !type || type[1] === 'RESYNC') continue;
    ids.push(Number(id[1]));
    if (type[1] === 'RUN_FINISHED') sawFinished = true;
  }
  eventsReceived.add(ids.length);
  if (sawFinished) finished.add(1);
  check(res, {
    'stream 200': (r) => r.status === 200,
    'saw RUN_FINISHED': () => sawFinished,
    'ids strictly increasing': () => ids.every((v, i) => i === 0 || v > ids[i - 1]),
  });
  // The last event ids are compared across subscribers by load/run-baseline.sh (stdout).
  console.log(`vu=${exec.vu.idInTest} events=${ids.length} last=${ids.slice(-3).join(',')}`);
}

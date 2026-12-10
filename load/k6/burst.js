// PRD-12 FR-7: the orchestration-throughput burst. Creates RUNS runs as fast as VUS clients can;
// with noop workers (TESTGRID_WORKER_TEST_MODE=noop) load/run-baseline.sh then measures from the
// database how long dispatch → claim → complete takes, separately from browser cost.
import http from 'k6/http';
import { check } from 'k6';
import exec from 'k6/execution';

const API = __ENV.API_URL || 'http://api:8080';
const PROJECT = '00000000-0000-4000-8000-000000000001';
const HEADERS = {
  Authorization: `Bearer ${__ENV.TESTGRID_ADMIN_TOKEN}`,
  'Content-Type': 'application/json',
};

export const options = {
  scenarios: {
    burst: {
      executor: 'shared-iterations',
      vus: Number(__ENV.VUS || 10),
      iterations: Number(__ENV.RUNS || 300),
      maxDuration: '5m',
    },
  },
  thresholds: { http_req_failed: ['rate<0.01'] },
  summaryTrendStats: ['min', 'med', 'avg', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export default function () {
  const key = `${__ENV.RUN_TAG || 'burst'}-${exec.scenario.iterationInTest}`;
  const res = http.post(
    `${API}/api/v1/projects/${PROJECT}/runs`,
    JSON.stringify({
      suiteKey: 'checkout-smoke',
      targets: [{ executor: 'LOCAL', engine: 'chromium' }],
      trigger: 'MANUAL',
      idempotencyKey: key,
    }),
    { headers: HEADERS, tags: { name: 'POST /runs' } },
  );
  check(res, { 'create 202': (r) => r.status === 202 });
}

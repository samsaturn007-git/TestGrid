// PRD-12 FR-7: API create and list under a constant arrival rate (k6 2.4.0, run from Docker on the
// Compose network by load/run-baseline.sh). Every request carries the admin token from the
// environment; the run bodies are manifest keys only (ADR-003).
import http from 'k6/http';
import { check } from 'k6';
import exec from 'k6/execution';

const API = __ENV.API_URL || 'http://api:8080';
const PROJECT = '00000000-0000-4000-8000-000000000001';
const HEADERS = {
  Authorization: `Bearer ${__ENV.TESTGRID_ADMIN_TOKEN}`,
  'Content-Type': 'application/json',
};
const DURATION = __ENV.DURATION || '60s';
const RUN_TAG = __ENV.RUN_TAG || 'load';

export const options = {
  scenarios: {
    create: {
      executor: 'constant-arrival-rate',
      exec: 'create',
      rate: Number(__ENV.CREATE_RATE || 10),
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: 20,
      maxVUs: 60,
    },
    list: {
      executor: 'constant-arrival-rate',
      exec: 'list',
      rate: Number(__ENV.LIST_RATE || 40),
      timeUnit: '1s',
      duration: DURATION,
      preAllocatedVUs: 20,
      maxVUs: 60,
    },
  },
  thresholds: {
    'http_req_failed{scenario:create}': ['rate<0.01'],
    'http_req_duration{scenario:create}': ['p(95)<500'],
    'http_req_failed{scenario:list}': ['rate<0.01'],
    'http_req_duration{scenario:list}': ['p(95)<300'],
  },
  summaryTrendStats: ['min', 'med', 'avg', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function create() {
  const key = `${RUN_TAG}-${exec.vu.idInTest}-${exec.scenario.iterationInTest}-${Date.now()}`;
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

export function list() {
  const res = http.get(`${API}/api/v1/runs?limit=20`, {
    headers: HEADERS,
    tags: { name: 'GET /runs' },
  });
  check(res, { 'list 200': (r) => r.status === 200 });
}

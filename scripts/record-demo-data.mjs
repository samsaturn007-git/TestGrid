// PRD-12 FR-8 / T6: records the static demo's data from a real stack. Run it through
// scripts/demo-record.sh, which starts a separate, fresh Compose project for it.
//
//   1. creates a small, varied set of real runs through the API (admin token from .env):
//      every engine, the fixture modes, a sharded run and a rerun of failed targets;
//   2. waits until every one is terminal;
//   3. browses the real dashboard (nginx, UI token) with Playwright through every page the demo
//      offers, and records each GET /api/v1 answer (2xx JSON) under its path and query;
//   4. refuses to write anything that contains a secret value from .env;
//   5. writes demo-data/responses.json and demo-data/meta.json.
//
// Usage: node scripts/record-demo-data.mjs [dashboardUrl] [apiUrl]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
const require = createRequire(new URL('../worker/package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const [web = 'http://127.0.0.1:3000', api = 'http://127.0.0.1:8080'] = process.argv.slice(2);
const env = Object.fromEntries(
  readFileSync(new URL('../.env', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => /^[A-Z][A-Z0-9_]*=/.test(l))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
);
const AUTH = { Authorization: `Bearer ${env.TESTGRID_ADMIN_TOKEN}` };
const PROJECT = '00000000-0000-4000-8000-000000000001';
const tag = `demo-${Date.now()}`;

async function call(method, path, body) {
  const res = await fetch(`${api}/api/v1${path}`, {
    method,
    headers: { ...AUTH, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`);
  return res.json();
}

const local = (engine) => ({ executor: 'LOCAL', engine });
const plan = [
  {
    suiteKey: 'checkout-smoke',
    targets: ['chromium', 'firefox', 'webkit'].map(local),
    mode: 'PASS',
  },
  { suiteKey: 'checkout-smoke', targets: [local('chromium')], mode: 'PRODUCT_DEFECT' },
  { suiteKey: 'checkout-smoke', targets: [local('firefox')], mode: 'AUTOMATION_FLAKE' },
  { suiteKey: 'checkout-smoke', targets: [local('webkit')], mode: 'SELECTOR_DRIFT' },
  { suiteKey: 'checkout-smoke', targets: [local('chromium')], mode: 'TIMEOUT' },
  { suiteKey: 'catalog-regression', targets: ['chromium', 'firefox'].map(local), mode: 'PASS' },
  {
    suiteKey: 'checkout-smoke',
    targets: [local('chromium')],
    mode: 'PASS',
    sharding: { mode: 'DURATION_BALANCED', shards: 2 },
  },
];

console.log(`--- creating ${plan.length} runs`);
const runs = [];
for (const [i, p] of plan.entries()) {
  const run = await call('POST', `/projects/${PROJECT}/runs`, {
    suiteKey: p.suiteKey,
    targets: p.targets,
    trigger: 'MANUAL',
    idempotencyKey: `${tag}-${i}`,
    fixture: { mode: p.mode, seed: 42 },
    ...(p.sharding ? { sharding: p.sharding } : {}),
  });
  runs.push({ id: run.id, suiteKey: p.suiteKey, mode: p.mode });
}

async function waitTerminal(ids) {
  for (let i = 0; i < 300; i++) {
    const states = await Promise.all(ids.map((id) => call('GET', `/runs/${id}`)));
    if (states.every((r) => !['QUEUED', 'RUNNING'].includes(r.status))) return states;
    await new Promise((r) => setTimeout(r, 3000));
  }
  throw new Error('runs did not finish within 15 minutes');
}
let finished = await waitTerminal(runs.map((r) => r.id));
console.log(finished.map((r) => `${r.id} ${r.status}`).join('\n'));

// A rerun of the product defect's failed targets, so the demo shows the rerun link.
const defect = runs.find((r) => r.mode === 'PRODUCT_DEFECT');
const rerun = await call('POST', `/runs/${defect.id}/rerun`, {
  scope: 'FAILED_TARGETS',
  idempotencyKey: `${tag}-rerun`,
});
runs.push({ id: rerun.id, suiteKey: 'checkout-smoke', mode: 'RERUN' });
finished = await waitTerminal(runs.map((r) => r.id));

console.log('--- recording the dashboard');
const responses = {};
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.on('response', async (res) => {
  const url = new URL(res.url());
  if (!url.pathname.startsWith('/api/v1/') || res.request().method() !== 'GET') return;
  if (!res.ok() || !(res.headers()['content-type'] ?? '').includes('json')) return;
  try {
    responses[url.pathname.slice('/api/v1'.length) + url.search] = await res.json();
  } catch {
    // a response the page abandoned
  }
});
async function visit(path) {
  await page.goto(web + path);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(800);
  console.log(`  ${path}`);
}
await visit('/');
await visit('/runs');
await visit('/suites');
await visit(`/projects/${PROJECT}/suites`);
await visit('/workers');
for (const r of runs) await visit(`/runs/${r.id}`);
await visit(`/compare?base=${runs[0].id}&head=${defect.id}`);
await visit('/failures');
const groupsKey = Object.keys(responses).find((k) => /^\/failure-groups(\?|$)/.test(k));
const groups = groupsKey ? responses[groupsKey] : undefined;
console.log(
  `  failure groups listed under ${groupsKey ?? '(none)'}: ${groups?.items?.length ?? 0}`,
);
for (const g of (groups?.items ?? []).slice(0, 6)) await visit(`/failures/${g.id}`);
for (const caseKey of ['cart-total', 'checkout-happy-path', 'add-to-cart']) {
  await visit(`/cases/${caseKey}?suiteKey=checkout-smoke`);
}
await visit('/policy');
await visit(`/projects/${PROJECT}/policy`);
await visit('/quarantines');
await visit('/benchmarks');
await browser.close();

// SEC-002: nothing secret may be published.
const blob = JSON.stringify(responses);
const secrets = Object.entries(env).filter(
  ([k, v]) => /TOKEN|PASSWORD|KEY|SECRET/.test(k) && v.length >= 8,
);
const leaked = secrets.filter(([, v]) => blob.includes(v)).map(([k]) => k);
if (leaked.length) {
  console.error(`refusing to write: the recording contains the value of ${leaked.join(', ')}`);
  process.exit(1);
}

mkdirSync(new URL('../demo-data/', import.meta.url), { recursive: true });
const sorted = Object.fromEntries(Object.entries(responses).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(
  new URL('../demo-data/responses.json', import.meta.url),
  JSON.stringify(sorted, null, 1) + '\n',
);
writeFileSync(
  new URL('../demo-data/meta.json', import.meta.url),
  JSON.stringify(
    {
      capturedAt: new Date().toISOString(),
      source:
        'A fresh local TestGrid stack (scripts/demo-record.sh): real Playwright runs on Chromium, Firefox and WebKit against the owned demo shop, with its fixture modes.',
      commit: execFileSync('git', ['rev-parse', 'HEAD']).toString().trim(),
      runs: finished.map((r) => ({ id: r.id, status: r.status })),
      responses: Object.keys(sorted).length,
    },
    null,
    2,
  ) + '\n',
);
console.log(`recorded ${Object.keys(sorted).length} responses for ${runs.length} runs`);

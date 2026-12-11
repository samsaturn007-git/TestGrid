// PRD-13 FR-4 (T3): a silent, captioned walkthrough video that follows the PORTFOLIO_PLAYBOOK
// script, recorded with the pinned Playwright Chromium against a stack after `make demo
// PROFILE=obs` (and `scripts/media-shots.mjs`). Everything it shows is live: it starts a real
// three-engine run from the dashboard, then opens the newest PRODUCT_DEFECT run and make demo's
// worker-kill run. Captions are an overlay drawn into each page; there is no narration.
//
//   node scripts/record-walkthrough.mjs <out.webm> [--github]
//
// --github also opens the public red-gate Actions run on github.com (no sign-in).
import { mkdtempSync, renameSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { adminAuth } from './admin-token.ts';
const require = createRequire(new URL('../worker/package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const [out, flag] = process.argv.slice(2);
if (!out) {
  console.error('usage: node scripts/record-walkthrough.mjs <out.webm> [--github]');
  process.exit(2);
}
const WEB = 'http://127.0.0.1:3000';
const API = 'http://127.0.0.1:8080/api/v1';
const JAEGER = 'http://127.0.0.1:16686';
const GRAFANA = 'http://127.0.0.1:3001';
const RED_GATE = 'https://github.com/samsaturn007-git/TestGrid/actions/runs/45467626156';
const TERMINAL = ['PASSED', 'FAILED', 'TIMED_OUT', 'INFRA_ERROR', 'CANCELLED'];

const api = async (p) => {
  const res = await fetch(API + p, { headers: adminAuth() });
  if (!res.ok) throw new Error(`${p} → ${res.status}`);
  return res.json();
};
const traceOf = (runId) =>
  spawnSync(
    'docker',
    [
      ...['compose', '-f', 'infra/compose/compose.yaml', '--env-file', '.env'],
      ...['exec', '-T', 'postgres', 'sh', '-c'],
      'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "$1"',
      'sh',
      `SELECT traceparent FROM runs WHERE id = '${runId}'`,
    ],
    { encoding: 'utf8' },
  )
    .stdout.trim()
    .split('-')[1];

const defect = (await api('/runs?suiteKey=checkout-smoke&status=FAILED&limit=1')).items[0];
const kill = (await api('/runs?suiteKey=synthetic-xl&limit=1')).items[0];
if (!defect || !kill) {
  console.error('needs a FAILED checkout-smoke run and a synthetic-xl run: run `make demo` first');
  process.exit(2);
}

const videoDir = mkdtempSync(path.join(os.tmpdir(), 'tg-video-'));
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 720 },
  recordVideo: { dir: videoDir, size: { width: 1280, height: 720 } },
  colorScheme: 'dark',
});
const page = await context.newPage();
const started = Date.now();
const wait = (ms) => page.waitForTimeout(ms);

// The caption overlay: a fixed bar at the bottom, redrawn after every navigation.
async function caption(text) {
  const elapsed = Math.round((Date.now() - started) / 1000);
  console.log(
    `${String(Math.floor(elapsed / 60))}:${String(elapsed % 60).padStart(2, '0')} ${text}`,
  );
  await page.evaluate(`(() => {
    let el = document.getElementById('tg-caption');
    if (!el) {
      el = document.createElement('div');
      el.id = 'tg-caption';
      el.style.cssText = 'position:fixed;left:24px;right:24px;bottom:20px;z-index:2147483647;' +
        'padding:12px 18px;border-radius:10px;background:rgba(10,12,16,.92);color:#f4f6fa;' +
        'font:500 17px/1.4 system-ui,sans-serif;box-shadow:0 4px 24px rgba(0,0,0,.5);' +
        'border:1px solid rgba(255,255,255,.15);pointer-events:none';
      document.body.appendChild(el);
    }
    el.textContent = ${JSON.stringify(text)};
  })()`);
}
async function go(url, text, settle = 1500) {
  await page.goto(url);
  await wait(settle);
  await caption(text);
}
const scroll = (y) => page.evaluate(`window.scrollTo({ top: ${y}, behavior: 'smooth' })`);

// 0:00 The problem, and a run on three engines from the dashboard.
await go(
  `${WEB}/`,
  'TestGrid runs one registered Playwright suite on Chromium, Firefox and WebKit, survives crashed workers, and explains every failure.',
);
await wait(5000);
await page.getByRole('button', { name: 'New run' }).click();
const dialog = page.getByRole('dialog', { name: 'New run' });
// catalog-regression, so the live run doesn't add to checkout-smoke's case history, which the
// compare and failure-group pages below read.
await dialog.getByLabel('Suite').selectOption('catalog-regression');
for (const engine of ['chromium', 'firefox', 'webkit']) {
  await dialog.getByRole('checkbox', { name: engine, exact: true }).check();
}
await dialog.getByRole('radio', { name: /^PASS/ }).check();
await caption(
  'A run names a suite from the committed manifest and some engines. No URLs, no code: nothing user-supplied executes.',
);
await wait(5000);
await dialog.getByRole('button', { name: 'Start run' }).click();
await page.waitForURL(/\/runs\/[0-9a-f-]{36}$/);
const runId = page.url().split('/').pop();

// 0:20 The live matrix, the worker registry, the attempt timeline.
await caption(
  'The API stores the targets and an outbox row in one transaction. A dispatcher releases them under a global session cap.',
);
for (let i = 0; ; i++) {
  await wait(1000);
  if (i === 8) {
    await caption(
      'Server-sent events fill the browser matrix live. Reconnects replay from the event table, so nothing is missed.',
    );
  }
  if (TERMINAL.includes((await api(`/runs/${runId}`)).status) || i > 90) break;
}
await wait(2500);
await go(
  `${WEB}/workers`,
  'The worker registry: engines, slots, heartbeats, and active sessions against the cap.',
  1500,
);
await wait(6000);
await page.goto(`${WEB}/runs/${runId}`);
await page.getByRole('region', { name: 'Timeline' }).scrollIntoViewIfNeeded();
await wait(800);
await caption(
  'Each attempt has a timeline: claim, heartbeats every 10 s, each case, and artifacts.',
);
await wait(6000);

// 0:50 PRODUCT_DEFECT: failed cell, screenshot, trace, fingerprint group, compare.
await go(
  `${WEB}/runs/${defect.id}`,
  'A PRODUCT_DEFECT run: the shop adds the wrong tax, and cart-total fails on all three engines.',
);
await wait(5000);
await page
  .getByRole('button', { name: /^cart-total on chromium:.*Open details$/ })
  .first()
  .click();
await page
  .getByRole('dialog')
  .getByRole('img', { name: /^Screenshot of/ })
  .waitFor();
await wait(800);
await caption(
  'The failed case: the redacted error, the screenshot, and the Playwright trace behind a 5-minute signed link.',
);
await wait(7000);
await page.keyboard.press('Escape');
const groupId = (await api(`/runs/${defect.id}/results`)).targets
  .flatMap((t) => t.attempts[0]?.caseResults ?? [])
  .find((c) => c.caseKey === 'cart-total')?.fingerprintId;
if (groupId) {
  const group = await api(`/failure-groups/${groupId}`);
  await go(
    `${WEB}/failures/${groupId}`,
    'Failures are fingerprinted and grouped. Ordered rules give a category, a confidence and the evidence; a person can override it.',
  );
  await wait(5000);
  await caption(
    `This group: ${group.category} by rule ${group.ruleId}, confidence ${group.confidence}, from ${group.occurrenceCount} occurrences.`,
  );
  await wait(5000);
}
await page.goto(`${WEB}/runs/${defect.id}`);
await page.getByRole('link', { name: /Compare with last green/ }).click();
await page.getByRole('table').first().waitFor();
await wait(1000);
// The caption says what the comparison actually returned; the label depends on case history.
const cmp = await api(`/runs/compare?base=last-green&head=${defect.id}`);
const cart = cmp.rows.filter((r) => r.caseKey === 'cart-total');
const cats = [...new Set(cart.map((r) => r.category))].join(', ');
const still = cmp.counts.find((c) => c.category === 'STILL_PASSING')?.count ?? 0;
await caption(
  `Compare with the last green run: cart-total passed there and fails here on ${cart.length} engines (${cats}); ${still} case results still pass.`,
);
await wait(8000);

// 1:25 Recovery: make demo's worker kill, and the chaos scoreboard.
await page.goto(`${WEB}/runs/${kill.id}`);
await page.getByRole('region', { name: 'Timeline' }).scrollIntoViewIfNeeded();
await wait(1000);
await caption(
  'make demo killed the worker (SIGKILL) during a 30 s test. Its lease ran out, the reaper abandoned attempt 1 and kept it.',
);
await wait(8000);
await caption(
  'The target was requeued with a new dispatch generation, and attempt 2 passed. A stale message would get 409.',
);
await wait(7000);
if ((await api('/capabilities')).chaos) {
  await page.goto(`${WEB}/chaos`);
  await page
    .getByRole('link')
    .filter({ hasText: /2026-12-07/ })
    .first()
    .click();
  await wait(1500);
  await caption(
    'The chaos lab: 10 drills x 10 repeats, invariants I1-I9 checked after each. The zombie worker (D7) gets 410 when it wakes. 100/100 passed.',
  );
  await wait(10000);
}

// 2:05 One trace through API, AMQP, worker and each test; Grafana.
const traceId = traceOf(runId);
if (
  traceId &&
  (await fetch(JAEGER).then(
    (r) => r.ok,
    () => false,
  ))
) {
  await go(
    `${JAEGER}/trace/${traceId}`,
    'One Jaeger trace follows the run from POST /runs through the outbox and RabbitMQ to the worker and every Playwright test.',
    3000,
  );
  await wait(9000);
  await go(
    `${GRAFANA}/d/testgrid/testgrid?orgId=1&from=now-30m&to=now&kiosk`,
    'Grafana: queue wait, attempts by status, active sessions against the cap, outbox lag, dead letters.',
    5000,
  );
  await wait(8000);
}

// 2:35 The quality gate, quarantine, and the deploy veto.
await page.goto(`${WEB}/runs/${defect.id}`);
const quality = page.getByRole('region', { name: /Quality/ }).first();
if (await quality.count()) await quality.scrollIntoViewIfNeeded();
await wait(800);
await caption(
  'The quality gate: versioned policy rules with evidence. This run fails, so the CLI exits 1; infrastructure trouble exits 2.',
);
await wait(8000);
await go(
  `${WEB}/quarantines`,
  'A flaky case is suggested for quarantine. Every quarantine is audited and expires; quarantined failures stay visible.',
);
await wait(8000);
if (flag === '--github') {
  await go(
    RED_GATE,
    'On GitHub, a red gate fails the check and the deploy job is skipped: the veto.',
    3000,
  );
  await wait(5000);
  await scroll(650);
  await wait(1200);
  await caption(
    'The gate writes a summary table: outcome, the rules that failed, and the failed cases.',
  );
  await wait(6000);
}

// 3:05 Benchmarks, including where it didn't help.
await go(
  `${WEB}/benchmarks`,
  'Benchmarks: 5 matched trials per cell. Balanced sharding cut makespan 66 % at 3 shards; LPT ordering made waits worse, so FIFO stays.',
  2000,
);
await wait(6000);
await scroll(700);
await wait(6000);
await caption(
  'Raw CSVs, plots, the chaos scoreboard and every PRD evidence file are linked from docs/EVIDENCE_INDEX.md.',
);
await wait(6000);

const video = page.video();
await context.close();
await browser.close();
renameSync(await video.path(), out);
rmSync(videoDir, { recursive: true, force: true });
console.log(`saved ${out} (${Math.round((Date.now() - started) / 1000)} s)`);

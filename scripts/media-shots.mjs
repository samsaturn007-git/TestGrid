// PRD-13 FR-4 (T3): the README GIF's frames and the reviewer screenshots, taken with the pinned
// Playwright Chromium (headless) against a running stack after `make demo PROFILE=obs`.
//
//   node scripts/media-shots.mjs <outDir> <framesDir> defect   # on a fresh database, before make demo
//   node scripts/media-shots.mjs <outDir> <framesDir> rest     # after make demo
//
// `defect` starts a three-engine PASS run through the API as the last green baseline, then one
// real three-engine PRODUCT_DEFECT run through the dashboard's new-run dialog, photographs it
// filling in, opens the failed case and compares with the last green run. On a fresh database
// those pages show what a reviewer's first run shows (case health needs 5 results to label a
// case). `rest` photographs the other pages, including make demo's worker kill and the flaky
// suggestion. Jaeger, Grafana and the chaos page are skipped, with a note, when they aren't up.
// bench/make-gif.py assembles the frames. Nothing here reads or shows a secret: the dashboard gets
// its UI token from nginx, and this script's own API reads send the admin token in a header only.
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { adminAuth } from './admin-token.ts';
const require = createRequire(new URL('../worker/package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const [outDir, framesDir, phase] = process.argv.slice(2);
if (!outDir || !framesDir || !['defect', 'rest'].includes(phase)) {
  console.error('usage: node scripts/media-shots.mjs <outDir> <framesDir> defect|rest');
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
mkdirSync(framesDir, { recursive: true });
const WEB = 'http://127.0.0.1:3000';
const API = 'http://127.0.0.1:8080/api/v1';
const JAEGER = 'http://127.0.0.1:16686';
const GRAFANA = 'http://127.0.0.1:3001';
const TERMINAL = ['PASSED', 'FAILED', 'TIMED_OUT', 'INFRA_ERROR', 'CANCELLED'];

const api = async (p, body) => {
  const res = await fetch(API + p, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...adminAuth() },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!res.ok) throw new Error(`${p} → ${res.status}`);
  return res.json();
};
const waitRun = async (id) => {
  for (;;) {
    const run = await api(`/runs/${id}`);
    if (TERMINAL.includes(run.status)) return run;
    await new Promise((r) => setTimeout(r, 1000));
  }
};
const up = (url) =>
  fetch(url).then(
    (r) => r.ok,
    () => false,
  );

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1,
  colorScheme: 'dark',
});
const page = await context.newPage();
const saved = [];
const shot = async (name, target = page, opts = {}) => {
  const file = path.join(outDir, name);
  await target.screenshot({ path: file, ...opts });
  saved.push(file);
};
let frame = 0;
// One frame; `hold` is how long the GIF shows it (ms), carried in the file name for make-gif.py.
const snap = async (hold) => {
  frame += 1;
  await page.screenshot({
    path: path.join(framesDir, `${String(frame).padStart(3, '0')}-${hold}.png`),
  });
};

// 1. The GIF: start a run from the dashboard and watch it fill in.
async function phaseDefect() {
  const baseline = await api('/projects/00000000-0000-4000-8000-000000000001/runs', {
    suiteKey: 'checkout-smoke',
    targets: ['chromium', 'firefox', 'webkit'].map((engine) => ({ executor: 'LOCAL', engine })),
    trigger: 'MANUAL',
    idempotencyKey: `media-baseline-${Date.now()}`,
    fixture: { mode: 'PASS', seed: 42 },
  });
  const green = await waitRun(baseline.id);
  console.log('baseline', baseline.id, green.status);
  await page.goto(`${WEB}/`);
  await page.getByRole('button', { name: 'New run' }).waitFor();
  await page.waitForTimeout(800);
  await snap(1500);
  await page.getByRole('button', { name: 'New run' }).click();
  const dialog = page.getByRole('dialog', { name: 'New run' });
  await dialog.getByLabel('Suite').selectOption('checkout-smoke');
  for (const engine of ['chromium', 'firefox', 'webkit']) {
    await dialog.getByRole('checkbox', { name: engine, exact: true }).check();
  }
  await dialog.getByRole('radio', { name: /^PRODUCT_DEFECT/ }).check();
  await page.waitForTimeout(300);
  await snap(2200);
  await dialog.getByRole('button', { name: 'Start run' }).click();
  await page.waitForURL(/\/runs\/[0-9a-f-]{36}$/);
  const runId = page.url().split('/').pop();
  console.log('run', runId);
  for (;;) {
    await page.waitForTimeout(900);
    await snap(450);
    const run = await api(`/runs/${runId}`);
    if (TERMINAL.includes(run.status)) break;
  }
  await page.waitForTimeout(1500);
  await snap(1800);
  // Focus left on the skip link would draw it over the page header.
  await page.evaluate('document.activeElement && document.activeElement.blur()');
  await shot('run-detail.png', page, { fullPage: true });

  const quality = page.getByRole('region', { name: /Quality/ });
  if (await quality.count()) {
    await quality.first().scrollIntoViewIfNeeded();
    await shot('quality-gate-panel.png', quality.first());
  }

  // The failed case on chromium: screenshot, error, trace and log in the drawer.
  await page.evaluate('window.scrollTo(0, 0)');
  await page
    .getByRole('button', { name: /^cart-total on chromium:.*Open details$/ })
    .first()
    .click();
  const drawer = page.getByRole('dialog');
  const img = drawer.getByRole('img', { name: /^Screenshot of/ });
  await img.waitFor();
  await page.waitForFunction((el) => el.complete && el.naturalWidth > 0, await img.elementHandle());
  await page.waitForTimeout(500);
  await snap(3500);
  await shot('failure-drawer.png');
  await page.keyboard.press('Escape');

  // Compare with the last green run.
  await page.getByRole('link', { name: /Compare with last green/ }).click();
  await page.getByRole('table').first().waitFor();
  await page.waitForTimeout(800);
  await snap(3500);
  await shot('compare.png', page, { fullPage: true });

  const groupId = (await api(`/runs/${runId}/results`)).targets
    .flatMap((t) => t.attempts[0]?.caseResults ?? [])
    .find((c) => c.caseKey === 'cart-total')?.fingerprintId;
  if (groupId) {
    await page.goto(`${WEB}/failures/${groupId}`);
    await page.waitForTimeout(1500);
    await shot('failure-group.png', page, { fullPage: true });
  }
  return runId;
}

async function phaseRest() {
  // 2. Stills.
  await page.goto(`${WEB}/`);
  await page.waitForTimeout(1500);
  await shot('dashboard-overview.png', page, { fullPage: true });

  await page.goto(`${WEB}/runs`);
  await page.waitForTimeout(1500);
  await shot('runs-list.png');

  await page.goto(`${WEB}/quarantines`);
  await page.waitForTimeout(1500);
  await shot('quarantines.png', page, { fullPage: true });

  await page.goto(`${WEB}/cases/checkout-happy-path?suiteKey=checkout-smoke`);
  await page.waitForTimeout(1500);
  await shot('case-history.png', page, { fullPage: true });

  const kill = (await api('/runs?suiteKey=synthetic-xl&limit=1')).items[0];
  if (kill) {
    await page.goto(`${WEB}/runs/${kill.id}`);
    const timeline = page.getByRole('region', { name: 'Timeline' });
    await timeline
      .getByText(/heartbeats?/)
      .first()
      .waitFor();
    await page.waitForTimeout(800);
    await shot('worker-kill-timeline.png', timeline);
  } else {
    console.log('note: no synthetic-xl run; run `make demo` first for the worker-kill timeline');
  }

  await page.goto(`${WEB}/workers`);
  await page.waitForTimeout(1500);
  await shot('workers.png', page, { fullPage: true });

  await page.goto(`${WEB}/benchmarks`);
  await page.waitForTimeout(2000);
  await shot('benchmarks.png', page, { fullPage: true });

  if ((await api('/capabilities')).chaos) {
    await page.goto(`${WEB}/chaos`);
    await page
      .getByRole('link')
      .filter({ hasText: /2026-12-07/ })
      .first()
      .click();
    await page.waitForTimeout(2000);
    await shot('chaos-scoreboard.png', page, { fullPage: true });
  } else {
    console.log('note: chaos is off (TESTGRID_CHAOS); skipped the chaos scoreboard page');
  }
}

// 3. Jaeger and Grafana, when the obs profile is up: the defect run's trace.
async function phaseObs(runId) {
  if (await up(JAEGER)) {
    const sql = await import('node:child_process').then(({ spawnSync }) =>
      spawnSync(
        'docker',
        [
          'compose',
          '-f',
          'infra/compose/compose.yaml',
          '--env-file',
          '.env',
          'exec',
          '-T',
          'postgres',
          'sh',
          '-c',
          'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "$1"',
          'sh',
          `SELECT traceparent FROM runs WHERE id = '${runId}'`,
        ],
        { encoding: 'utf8' },
      ),
    );
    const traceId = sql.stdout.trim().split('-')[1];
    const obs = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
    await obs.goto(`${JAEGER}/trace/${traceId}`);
    await obs.getByText('playwright.case').first().waitFor({ timeout: 60_000 });
    await obs.waitForTimeout(1500);
    await shot('jaeger-trace.png', obs);
    await obs.setViewportSize({ width: 1600, height: 1500 });
    await obs.goto(`${GRAFANA}/d/testgrid/testgrid?orgId=1&from=now-30m&to=now&kiosk`);
    await obs.getByText('Queue wait p50 / p95').waitFor({ timeout: 30_000 });
    await obs.waitForFunction("document.querySelectorAll('.u-over').length >= 8", null, {
      timeout: 60_000,
    });
    await obs.waitForTimeout(6000);
    await shot('grafana-dashboard.png', obs, { fullPage: true });
  } else {
    console.log('note: Jaeger is not up (PROFILE=obs); skipped Jaeger and Grafana');
  }
}

if (phase === 'defect') {
  const runId = await phaseDefect();
  await phaseObs(runId);
} else {
  await phaseRest();
}
console.log(`saved ${saved.length} stills to ${outDir} and ${frame} frames to ${framesDir}`);
await browser.close();

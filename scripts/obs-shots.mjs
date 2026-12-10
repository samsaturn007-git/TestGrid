// PRD-12 AC-4 evidence: a screenshot of one run's trace in Jaeger and of the Grafana dashboard,
// taken with the pinned Playwright Chromium (headless) against `make up PROFILE=obs`.
// Usage: node scripts/obs-shots.mjs <traceId> <outDir> [jaegerUrl] [grafanaUrl]
import { createRequire } from 'node:module';
import path from 'node:path';
const require = createRequire(new URL('../worker/package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const [traceId, outDir, jaeger = 'http://127.0.0.1:16686', grafana = 'http://127.0.0.1:3001'] =
  process.argv.slice(2);
if (!/^[0-9a-f]{32}$/.test(traceId ?? '') || !outDir) {
  console.error('usage: node scripts/obs-shots.mjs <traceId> <outDir> [jaegerUrl] [grafanaUrl]');
  process.exit(2);
}
const browser = await chromium.launch();
const page = await browser.newPage({
  viewport: { width: 1600, height: 1100 },
  deviceScaleFactor: 1,
});

// Jaeger: the trace waterfall, fully expanded.
await page.goto(`${jaeger}/trace/${traceId}`);
await page.getByText('playwright.case').first().waitFor({ timeout: 30_000 });
await page.waitForTimeout(1000);
const jaegerShot = path.join(outDir, 'prd-12-jaeger-trace.png');
await page.screenshot({ path: jaegerShot, fullPage: true });

// Grafana: the provisioned dashboard (anonymous viewer), last 15 minutes. A viewport as tall as
// the dashboard, so the kiosk footer doesn't cover a row in the full-page shot.
await page.setViewportSize({ width: 1600, height: 1500 });
await page.goto(`${grafana}/d/testgrid/testgrid?orgId=1&from=now-15m&to=now&kiosk`);
await page.getByText('Queue wait p50 / p95').waitFor({ timeout: 30_000 });
// Every time-series panel draws a uPlot canvas once its query returns; then give it a refresh.
// A string, evaluated in the page (Node has no `document`).
await page.waitForFunction("document.querySelectorAll('.u-over').length >= 8", null, {
  timeout: 60_000,
});
await page.waitForTimeout(6000);
const grafanaShot = path.join(outDir, 'prd-12-grafana-dashboard.png');
await page.screenshot({ path: grafanaShot, fullPage: true });

console.log('saved', jaegerShot, grafanaShot);
await browser.close();

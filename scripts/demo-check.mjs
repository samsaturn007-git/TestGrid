// PRD-12 FR-8 / AC-5: the static demo can't run jobs. Serves the built demo from a bare static file
// server (no API behind it, like GitHub Pages), browses the main pages with the pinned Playwright
// Chromium, and fails if:
//   - any request goes to /api (there is no backend, so the bundle must never try one);
//   - any request is not a GET (nothing is created, changed or deleted);
//   - a write control is visible (New run, Start a run, Rerun, Cancel run, Revoke, Save, Apply…);
//   - the "Recorded sample" banner is missing or a recorded page shows an error.
// Usage: node scripts/demo-check.mjs <dist-demo directory>
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
const require = createRequire(new URL('../worker/package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const root = path.resolve(process.argv[2] ?? 'dist-demo');
if (!existsSync(path.join(root, 'index.html'))) {
  console.error(`no index.html in ${root}; build the demo first (pnpm --filter web build:demo)`);
  process.exit(2);
}
const responses = JSON.parse(
  readFileSync(new URL('../demo-data/responses.json', import.meta.url), 'utf8'),
);
const runId = Object.keys(responses)
  .map((p) => /^\/runs\/([0-9a-f-]{36})$/.exec(p)?.[1])
  .find(Boolean);
const groupId = Object.keys(responses)
  .map((p) => /^\/failure-groups\/([0-9a-f-]{36})$/.exec(p)?.[1])
  .find(Boolean);

const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.csv': 'text/csv',
};
const server = createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://x');
  let file = path.join(root, decodeURIComponent(url.pathname));
  if (!file.startsWith(root)) return res.writeHead(403).end();
  if (existsSync(file) && statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' });
  createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}/`;

const problems = [];
const requests = [];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.on('request', (r) => requests.push(`${r.method()} ${r.url()}`));

const pages = ['#/', '#/runs', '#/failures', '#/quarantines', '#/workers', '#/benchmarks'];
if (runId) pages.push(`#/runs/${runId}`);
if (groupId) pages.push(`#/failures/${groupId}`);
const WRITE =
  /^(New run|Start a run|Run .+|Rerun.*|Cancel run|Revoke.*|Save.*|Apply .+|Quarantine.*|Override.*|Create.*)$/;
for (const hash of pages) {
  await page.goto(base + hash);
  await page.getByRole('note', { name: 'Recorded sample' }).waitFor({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  const buttons = await page.getByRole('button').allInnerTexts();
  const writes = buttons.map((b) => b.trim()).filter((b) => WRITE.test(b));
  if (writes.length) problems.push(`${hash}: write controls visible: ${writes.join(', ')}`);
  const alerts = await page.getByRole('alert').allInnerTexts();
  if (alerts.some((a) => a.trim()))
    problems.push(`${hash}: error shown: ${alerts.join(' | ').slice(0, 200)}`);
  console.log(`  checked ${hash}`);
}
await browser.close();
server.close();

const api = requests.filter((r) => /\/api\//.test(r));
const writes = requests.filter((r) => !r.startsWith('GET '));
if (api.length) problems.push(`requests to an API: ${api.slice(0, 5).join(', ')}`);
if (writes.length) problems.push(`non-GET requests: ${writes.slice(0, 5).join(', ')}`);
console.log(
  `${requests.length} requests, all GET to the static host: ${!api.length && !writes.length}`,
);
for (const p of problems) console.log(`  FAIL ${p}`);
console.log(problems.length ? 'demo-check FAILED' : 'demo-check OK');
process.exit(problems.length ? 1 : 0);

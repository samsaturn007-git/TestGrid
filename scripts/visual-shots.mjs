// PRD-14: screenshots of the review UI for docs/media, from the running stack after
// `make visual-drill` (which leaves a restyled-shop DIFF to review). Dark theme, 1280 px, like the
// PRD-13 media. Reads only; it never approves or rejects anything.
//   node scripts/visual-shots.mjs docs/media
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { adminAuth } from './admin-token.ts';
const require = createRequire(new URL('../worker/package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const [outDir] = process.argv.slice(2);
if (!outDir) {
  console.error('usage: node scripts/visual-shots.mjs <outDir>');
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const WEB = 'http://127.0.0.1:3000';
const API = 'http://127.0.0.1:8080/api/v1';

const res = await fetch(`${API}/visual/comparisons?review=UNREVIEWED`, { headers: adminAuth() });
if (!res.ok) throw new Error(`comparisons → ${res.status}`);
const { items } = await res.json();
const target = items.find(
  (c) => c.outcome === 'DIFF' && c.key.caseKey === 'visual-checkout' && c.key.engine === 'chromium',
);
if (!target) throw new Error('no unreviewed chromium checkout DIFF: run make visual-drill first');

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1,
  colorScheme: 'dark',
});
const page = await context.newPage();
const saved = [];

await page.goto(`${WEB}/visual`);
await page.getByRole('table', { name: /Screenshot comparisons/ }).waitFor();
await page.screenshot({ path: path.join(outDir, 'visual-queue.png') });
saved.push('visual-queue.png');

await page.goto(`${WEB}/visual/${target.id}`);
for (const name of ['Baseline', 'Current', 'Diff']) {
  await page.getByRole('img', { name: new RegExp(`^${name}: `) }).waitFor();
}
await page.getByRole('slider').fill('60');
await page.screenshot({ path: path.join(outDir, 'visual-comparison.png'), fullPage: true });
saved.push('visual-comparison.png');

await browser.close();
console.log(`saved ${saved.join(', ')} for comparison ${target.id}`);

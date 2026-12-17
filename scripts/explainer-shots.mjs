// PRD-15: screenshots of the explainer UI for docs/media, from the running stack after
// `make eval-explainer` (which leaves an explanation on every labelled group). Dark theme, 1280 px,
// like the PRD-13 and PRD-14 media. Reads only; it never asks for an explanation or votes.
//   node scripts/explainer-shots.mjs docs/media
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { adminAuth } from './admin-token.ts';
const require = createRequire(new URL('../worker/package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const [outDir] = process.argv.slice(2);
if (!outDir) {
  console.error('usage: node scripts/explainer-shots.mjs <outDir>');
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });
const WEB = 'http://127.0.0.1:3000';
const API = 'http://127.0.0.1:8080/api/v1';
const PROJECT = '00000000-0000-4000-8000-000000000001';

const res = await fetch(`${API}/failure-groups?category=PRODUCT_SUSPECTED`, {
  headers: adminAuth(),
});
if (!res.ok) throw new Error(`failure-groups → ${res.status}`);
const group = (await res.json()).items[0];
if (!group) throw new Error('no PRODUCT_SUSPECTED group: run make eval-explainer first');

const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  deviceScaleFactor: 1,
  colorScheme: 'dark',
});
const page = await context.newPage();
const saved = [];

await page.goto(`${WEB}/failures/${group.id}`);
const panel = page.getByRole('region', { name: 'AI suggestion · optional' });
await panel.getByRole('article').first().waitFor();
await panel.scrollIntoViewIfNeeded();
await panel.screenshot({ path: path.join(outDir, 'explainer-suggestion.png') });
saved.push('explainer-suggestion.png');

await page.goto(`${WEB}/projects/${PROJECT}/explainer`);
await page.getByRole('region', { name: 'What is sent, and where' }).waitFor();
await page.screenshot({ path: path.join(outDir, 'explainer-settings.png'), fullPage: true });
saved.push('explainer-settings.png');

await browser.close();
console.log(`saved ${saved.join(', ')} for group ${group.id}`);

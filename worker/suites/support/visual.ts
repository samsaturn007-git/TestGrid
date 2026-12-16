import { writeFile } from 'node:fs/promises';
import type { Page, TestInfo } from '@playwright/test';

// PRD-14 FR-3: a stable capture. The worker image is pinned by digest (fonts and browser builds
// included), each test has its own fixture session, and here animations and the caret are off and
// web fonts have loaded. The viewport is the engine's Playwright device, recorded with the shot.
//
// The worker finds the shot by its attachment name and uploads it under the lease; the API
// compares it with the approved baseline (ADR-008). Nothing here fails the test: a visual
// difference is judged by the review and the optional `visual-diff` gate rule, not by the case.

const NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** `tg-snapshot:<name>:<width>x<height>:<browser version>`; parsed by the worker's report.ts. */
export const SNAPSHOT_PREFIX = 'tg-snapshot:';

export async function captureSnapshot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  if (!NAME.test(name) || name.length > 64) {
    throw new Error(`snapshot name must be a lowercase key, got ${JSON.stringify(name)}`);
  }
  const viewport = page.viewportSize();
  const version = page.context().browser()?.version();
  if (!viewport || !version) throw new Error('a snapshot needs a fixed viewport and a browser');
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const png = await page.screenshot({ animations: 'disabled', caret: 'hide', scale: 'css' });
  const file = testInfo.outputPath(`snapshot-${name}.png`);
  await writeFile(file, png);
  await testInfo.attach(
    `${SNAPSHOT_PREFIX}${name}:${viewport.width}x${viewport.height}:${version}`,
    {
      path: file,
      contentType: 'image/png',
    },
  );
}

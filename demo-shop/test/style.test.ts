import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { loadConfig } from '../src/server/config.ts';
import { startShop } from './helpers.ts';

// PRD-14 VIS-001: DEMO_SHOP_STYLE=regression marks the SPA shell so the stylesheet restyles the
// action buttons; the default serves the shell unchanged.

describe('DEMO_SHOP_STYLE', () => {
  let dir: string;
  before(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'shop-style-'));
    writeFileSync(
      path.join(dir, 'index.html'),
      '<!doctype html>\n<html lang="en">\n  <body><div id="root"></div></body>\n</html>\n',
    );
  });
  after(() => rmSync(dir, { recursive: true, force: true }));

  for (const [style, marked] of [
    ['baseline', false],
    ['regression', true],
  ] as const) {
    it(`${style}: the shell ${marked ? 'carries' : 'does not carry'} data-style`, async () => {
      const shop = await startShop({ clientDir: dir, style });
      try {
        const html = await (await fetch(`${shop.baseUrl}/checkout`)).text();
        assert.equal(html.includes('data-style="regression"'), marked);
      } finally {
        await shop.close();
      }
    });
  }

  it('accepts only the two exact values and defaults to baseline', () => {
    assert.equal(loadConfig({}, '/x').app.style, 'baseline');
    assert.equal(loadConfig({ DEMO_SHOP_STYLE: 'regression' }, '/x').app.style, 'regression');
    assert.throws(() => loadConfig({ DEMO_SHOP_STYLE: 'Regression' }, '/x'));
  });
});

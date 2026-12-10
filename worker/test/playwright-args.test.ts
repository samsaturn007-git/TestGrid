import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadManifest, suiteByKey } from '../src/manifest.ts';
import { ArgumentError, buildPlaywrightArgs, grepFor } from '../src/playwright-args.ts';

const suite = suiteByKey(loadManifest(), 'checkout-smoke').suite;
const base = {
  suite,
  engine: 'chromium',
  caseKeys: ['cart-total', 'add-to-cart'],
  configPath: '/app/worker/playwright.config.ts',
  outputDir: '/tmp/tg-attempt-x/out',
};

describe('buildPlaywrightArgs', () => {
  it('builds a typed argv from manifest data only', () => {
    assert.deepEqual(buildPlaywrightArgs(base), [
      'test',
      '--config=/app/worker/playwright.config.ts',
      '--project=chromium',
      '--reporter=json',
      '--output=/tmp/tg-attempt-x/out',
      '--retries=1',
      '--grep=(^|\\s)(@cart-total|@add-to-cart)(\\s|$)',
      'suites/checkout-smoke\\.spec\\.ts$',
    ]);
  });

  it('rejects an engine the suite does not allow', () => {
    const chromiumOnly = { ...suite, allowedEngines: ['chromium' as const] };
    assert.throws(
      () => buildPlaywrightArgs({ ...base, suite: chromiumOnly, engine: 'webkit' }),
      ArgumentError,
    );
    assert.throws(() => buildPlaywrightArgs({ ...base, engine: 'chrome' }), ArgumentError);
  });

  it('rejects case keys that are not in the manifest, including injection attempts', () => {
    for (const key of [
      'nope',
      '.*',
      'cart-total|.*',
      '--headed',
      '--grep=.*',
      'cart-total; rm -rf /',
      '$(id)',
    ]) {
      assert.throws(() => buildPlaywrightArgs({ ...base, caseKeys: [key] }), ArgumentError, key);
    }
    assert.throws(() => buildPlaywrightArgs({ ...base, caseKeys: [] }), ArgumentError);
    assert.throws(
      () => buildPlaywrightArgs({ ...base, caseKeys: ['cart-total', 'cart-total'] }),
      ArgumentError,
    );
  });

  it('rejects spec paths and directories the manifest schema would not allow', () => {
    const evil = { ...suite, specFiles: ['suites/../../etc/passwd'] };
    assert.throws(() => buildPlaywrightArgs({ ...base, suite: evil }), ArgumentError);
    assert.throws(() => buildPlaywrightArgs({ ...base, outputDir: 'relative/out' }), ArgumentError);
  });

  it('the grep selects exactly the claimed tags and nothing that merely starts with one', () => {
    const re = new RegExp(grepFor(['@cart-total']));
    assert.ok(re.test('cart total includes the fixed 8% tax @cart-total'));
    assert.ok(!re.test('something @cart-total-v2'));
    assert.ok(!re.test('something @x-cart-total'));
    const unicode = new RegExp(grepFor(['@cart-total']), 'u');
    assert.ok(unicode.test('t @cart-total'));
  });

  it('greps the whole suite and adds --shard for a PLAYWRIGHT_NATIVE shard (N56)', () => {
    const args = buildPlaywrightArgs({
      ...base,
      caseKeys: ['cart-total', 'apply-coupon'],
      shard: { mode: 'PLAYWRIGHT_NATIVE', index: 1, count: 3 },
    });
    const all = suite.cases.map((c) => c.tag).join('|');
    assert.ok(args.includes(`--grep=(^|\\s)(${all})(\\s|$)`), args.join(' '));
    assert.ok(args.includes('--shard=2/3'));
  });

  it('greps only the assigned cases for a DURATION_BALANCED shard, with no --shard', () => {
    const args = buildPlaywrightArgs({
      ...base,
      shard: { mode: 'DURATION_BALANCED', index: 0, count: 2 },
    });
    assert.ok(args.includes('--grep=(^|\\s)(@cart-total|@add-to-cart)(\\s|$)'));
    assert.ok(!args.some((a) => a.startsWith('--shard')));
  });

  it('rejects a shard outside 1 … 4 or an index past the count', () => {
    for (const shard of [
      { index: 2, count: 2 },
      { index: -1, count: 2 },
      { index: 0, count: 5 },
      { index: 0, count: 0 },
      { index: 0.5, count: 2 },
    ]) {
      assert.throws(
        () => buildPlaywrightArgs({ ...base, shard: { mode: 'PLAYWRIGHT_NATIVE', ...shard } }),
        ArgumentError,
        JSON.stringify(shard),
      );
    }
  });

  it('N62: passes --workers only for a suite that sets playwrightWorkers', () => {
    assert.ok(!buildPlaywrightArgs(base).some((a) => a.startsWith('--workers')));
    const synthetic = suiteByKey(loadManifest(), 'synthetic-duration').suite;
    const args = buildPlaywrightArgs({ ...base, suite: synthetic, caseKeys: ['syn-dur-01'] });
    assert.ok(args.includes('--workers=1'), args.join(' '));
    for (const bad of [0, 5, 1.5]) {
      assert.throws(
        () => buildPlaywrightArgs({ ...base, suite: { ...suite, playwrightWorkers: bad } }),
        ArgumentError,
        String(bad),
      );
    }
  });
});

describe('PRD-12 FR-5: the trace reporter', () => {
  it('adds the worker’s own reporter after json, and nothing when tracing is off', () => {
    assert.ok(buildPlaywrightArgs(base).includes('--reporter=json'));
    const args = buildPlaywrightArgs({
      ...base,
      traceReporter: '/app/worker/src/otel-reporter.ts',
    });
    assert.ok(args.includes('--reporter=json,/app/worker/src/otel-reporter.ts'), args.join(' '));
  });

  it('refuses any other path, so no reporter or flag can be smuggled in (ADR-003)', () => {
    for (const traceReporter of [
      'otel-reporter.ts',
      '/tmp/evil.ts',
      '/app/worker/src/otel-reporter.ts,list',
      '/app/worker/src/otel-reporter.ts --headed',
      '/app/../etc/otel-reporter.ts.js',
      '/app/../tmp/otel-reporter.ts',
    ]) {
      assert.throws(
        () => buildPlaywrightArgs({ ...base, traceReporter }),
        ArgumentError,
        traceReporter,
      );
    }
  });
});

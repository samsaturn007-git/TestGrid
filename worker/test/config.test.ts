import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { loadConfig } from '../src/config.ts';

const base = {
  TESTGRID_API_URL: 'http://api:8081',
  TESTGRID_WORKER_TOKEN: 'fake-service-token-for-tests-0123456789abcdef',
  DEMO_SHOP_INTERNAL: 'http://demo-shop:4173',
  RABBITMQ_USER: 'testgrid',
  RABBITMQ_PASSWORD: 'fake-password',
};

describe('loadConfig', () => {
  it('has no fault by default and falls back to worker-<hostname>', () => {
    const c = loadConfig(base);
    assert.equal(c.fault, null);
    assert.match(c.workerId, /^worker-[A-Za-z0-9._-]+$/);
    assert.equal(c.slots, 1);
  });

  // PRD-10 FR-1 (N46): the chaos gate. CHAOS-004 for the worker.
  const chaos = { TESTGRID_PROFILE: 'local', TESTGRID_CHAOS: 'enabled' };

  it('honours TG_FAULT only behind the chaos gate (local profile and TESTGRID_CHAOS=enabled)', () => {
    const refused = /only honoured with TESTGRID_PROFILE=local and TESTGRID_CHAOS=enabled/;
    assert.throws(() => loadConfig({ ...base, TG_FAULT: 'after_claim' }), refused);
    // The local profile alone was enough before PRD-10; it no longer is.
    assert.throws(
      () => loadConfig({ ...base, TG_FAULT: 'after_claim', TESTGRID_PROFILE: 'local' }),
      refused,
    );
    assert.equal(loadConfig({ ...base, ...chaos, TG_FAULT: 'after_claim' }).fault, 'after_claim');
    // The API's point is accepted and ignored here.
    assert.equal(
      loadConfig({ ...base, ...chaos, TG_FAULT: 'after_publish_before_mark' }).fault,
      null,
    );
    assert.throws(() => loadConfig({ ...base, ...chaos, TG_FAULT: 'rm -rf' }));
  });

  it('CHAOS-004: refuses TESTGRID_CHAOS=enabled outside the local profile, and any other value', () => {
    for (const profile of [undefined, '', 'prod', 'LOCAL']) {
      assert.throws(
        () => loadConfig({ ...base, TESTGRID_CHAOS: 'enabled', TESTGRID_PROFILE: profile }),
        /TESTGRID_CHAOS=enabled is refused unless TESTGRID_PROFILE=local/,
      );
    }
    for (const value of ['on', 'true', 'Enabled']) {
      assert.throws(
        () => loadConfig({ ...base, TESTGRID_CHAOS: value, TESTGRID_PROFILE: 'local' }),
        /TESTGRID_CHAOS/,
      );
    }
    assert.equal(loadConfig({ ...base, ...chaos }).fault, null, 'the gate alone arms nothing');
  });

  it('PRD-07 TG_FAULT=browser_launch arms the launch fault only behind the chaos gate', () => {
    assert.throws(
      () => loadConfig({ ...base, TG_FAULT: 'browser_launch', TESTGRID_PROFILE: 'local' }),
      /only honoured with TESTGRID_PROFILE=local and TESTGRID_CHAOS=enabled/,
    );
    const armed = loadConfig({ ...base, ...chaos, TG_FAULT: 'browser_launch' });
    assert.equal(armed.browserLaunchFault, true);
    assert.equal(armed.fault, null, 'not a kill point');
    assert.equal(loadConfig({ ...base, ...chaos }).browserLaunchFault, false);
  });

  it('refuses slots outside 1..16 and a non-hostname broker host', () => {
    assert.throws(() => loadConfig({ ...base, TESTGRID_WORKER_SLOTS: '17' }));
    assert.throws(() => loadConfig({ ...base, RABBITMQ_HOST: 'evil.example/x' }));
  });

  it('PRD-06: honours the canary only in the local profile and only in a safe shape', () => {
    assert.equal(loadConfig(base).canary, null);
    assert.equal(loadConfig({ ...base, TESTGRID_CANARY_SECRET: '' }).canary, null);
    assert.throws(
      () => loadConfig({ ...base, TESTGRID_CANARY_SECRET: 'tg-canary-0123456789abcdef' }),
      /only honoured with TESTGRID_PROFILE=local/,
    );
    assert.equal(
      loadConfig({
        ...base,
        TESTGRID_PROFILE: 'local',
        TESTGRID_CANARY_SECRET: 'tg-canary-0123456789abcdef',
      }).canary,
      'tg-canary-0123456789abcdef',
    );
    assert.throws(
      () => loadConfig({ ...base, TESTGRID_PROFILE: 'local', TESTGRID_CANARY_SECRET: 'short' }),
      /TESTGRID_CANARY_SECRET/,
    );
  });
});

describe('PRD-09 cloud worker config (ADR-006)', () => {
  const cloud = {
    ...base,
    TESTGRID_WORKER_CLOUD: 'browserstack',
    TESTGRID_WORKER_ENGINES: '',
    BROWSERSTACK_USERNAME: 'test-only-user',
    BROWSERSTACK_ACCESS_KEY: 'test-only-access-key-0123456789',
  };

  it('a default worker is local with no BrowserStack settings', () => {
    const c = loadConfig(base);
    assert.equal(c.cloud, false);
    assert.equal(c.browserstack, null);
  });

  it('a cloud worker may serve no local engine and reads its credentials from the environment', () => {
    const c = loadConfig(cloud);
    assert.equal(c.cloud, true);
    assert.deepEqual(c.engines, []);
    assert.deepEqual(c.browserstack, {
      username: 'test-only-user',
      accessKey: 'test-only-access-key-0123456789',
    });
  });

  it('a cloud worker without credentials loads, and refuses each target later', () => {
    const c = loadConfig({
      ...cloud,
      BROWSERSTACK_USERNAME: undefined,
      BROWSERSTACK_ACCESS_KEY: undefined,
    });
    assert.equal(c.browserstack, null);
  });

  it('refuses a cloud worker with more than one slot, and a local one with no engine', () => {
    assert.throws(() => loadConfig({ ...cloud, TESTGRID_WORKER_SLOTS: '2' }), /SLOTS must be 1/);
    assert.throws(
      () => loadConfig({ ...base, TESTGRID_WORKER_ENGINES: '' }),
      /must name an engine/,
    );
    assert.throws(() => loadConfig({ ...cloud, TESTGRID_WORKER_CLOUD: 'saucelabs' }));
    assert.throws(() => loadConfig({ ...cloud, BROWSERSTACK_ACCESS_KEY: 'has a space in it' }));
  });

  it('credentials are never part of a non-cloud config', () => {
    const c = loadConfig({
      ...base,
      BROWSERSTACK_USERNAME: 'u',
      BROWSERSTACK_ACCESS_KEY: 'k'.repeat(20),
    });
    assert.equal(c.browserstack, null);
  });
});

describe('PRD-12 FR-7: the noop test mode', () => {
  it('is off by default and refused outside the local profile or on a cloud worker', () => {
    assert.equal(loadConfig(base).testMode, null);
    assert.throws(
      () => loadConfig({ ...base, TESTGRID_WORKER_TEST_MODE: 'noop' }),
      /only honoured with TESTGRID_PROFILE=local/,
    );
    assert.throws(
      () =>
        loadConfig({
          ...base,
          TESTGRID_WORKER_TEST_MODE: 'noop',
          TESTGRID_PROFILE: 'local',
          TESTGRID_WORKER_CLOUD: 'browserstack',
          TESTGRID_WORKER_ENGINES: '',
        }),
      /only honoured/,
    );
    assert.throws(() =>
      loadConfig({ ...base, TESTGRID_WORKER_TEST_MODE: 'shell', TESTGRID_PROFILE: 'local' }),
    );
    assert.equal(
      loadConfig({ ...base, TESTGRID_WORKER_TEST_MODE: 'noop', TESTGRID_PROFILE: 'local' })
        .testMode,
      'noop',
    );
  });
});

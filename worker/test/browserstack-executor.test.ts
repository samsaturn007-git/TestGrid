import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Writable } from 'node:stream';
import { describe, it } from 'node:test';
import pino from 'pino';
import type { AttemptDeps, Completion } from '../src/attempt.ts';
import { executeAttempt } from '../src/attempt.ts';
import {
  BrowserStackExecutor,
  browserstackYml,
  CLOUD_STARTUP_MS,
  readSessions,
  resolveSdkCli,
} from '../src/browserstack/executor.ts';
import { Claim } from '../src/claim.ts';
import { DEFAULT_WORKER_ROOT, loadManifest, loadProfiles, suiteByKey } from '../src/manifest.ts';

// PRD-09 FR-4 (ADR-006, N44, N45): the cloud executor with a fake SDK CLI. No BrowserStack is
// contacted; the credentials are fake.

const suites = loadManifest();
const profiles = loadProfiles();
const REVISION = suiteByKey(suites, 'checkout-smoke').revision;
const USER = 'test-only-user';
const KEY = 'test-only-access-key-0123456789';
const SESSION = '5e551001' + '0'.repeat(32);
const BUILD = 'b0'.repeat(20);
const FAKE_SDK = path.join(import.meta.dirname, 'fixtures', 'fake-sdk', 'runner.mjs');
const quiet = pino({ level: 'silent' }, new Writable({ write: (_c, _e, d) => d() }));

function claim(overrides: Record<string, unknown> = {}) {
  return Claim.parse({
    attemptId: '00000000-0000-4000-8000-0000000000a1',
    attemptNo: 1,
    runId: '00000000-0000-4000-8000-0000000000b1',
    targetId: '00000000-0000-4000-8000-0000000000c1',
    leaseToken: 'A'.repeat(43),
    leaseTtlSeconds: 30,
    heartbeatIntervalSeconds: 10,
    suite: { suiteKey: 'checkout-smoke', revision: REVISION },
    engine: 'chromium',
    executor: 'BROWSERSTACK',
    profileKey: 'bs-win11-chrome-latest',
    cloudBudget: { sessionsToday: 1, maxPerDay: 4 },
    caseKeys: [
      'add-to-cart',
      'apply-coupon',
      'browse-catalog',
      'card-declined',
      'cart-total',
      'checkout-happy-path',
    ],
    fixture: { mode: 'AUTOMATION_FLAKE', seed: 42 },
    timeoutMs: 60_000,
    ...overrides,
  });
}

const attemptDeps: AttemptDeps = {
  suites,
  workerRoot: DEFAULT_WORKER_ROOT,
  configPath: path.join(DEFAULT_WORKER_ROOT, 'playwright.config.ts'),
  baseUrl: 'http://127.0.0.1:4173',
  secrets: ['worker-token-not-a-secret-0123456789'],
  parentEnv: process.env,
};

function setup(overrides: Partial<ConstructorParameters<typeof BrowserStackExecutor>[0]> = {}) {
  const recorded: unknown[] = [];
  const marked: unknown[] = [];
  const seenDeps: AttemptDeps[] = [];
  const seenTimeouts: number[] = [];
  let sdkReport: Record<string, unknown> | null = null;
  const executor = new BrowserStackExecutor({
    attemptDeps,
    profiles,
    credentials: { username: USER, accessKey: KEY },
    api: {
      recordExternalSession: (attemptId, leaseToken, session) => {
        recorded.push({ attemptId, leaseToken, ...session });
        return Promise.resolve();
      },
    },
    rest: {
      markSession: (sessionId, status, reason) => {
        marked.push({ sessionId, status, reason });
        return Promise.resolve({} as never);
      },
    },
    log: quiet,
    sdkCliPath: FAKE_SDK,
    run: async (c, deps, signal, onEvidence) => {
      seenDeps.push(deps);
      seenTimeouts.push(c.timeoutMs);
      const result = await executeAttempt(c, { ...deps, onSpawn: () => {} }, signal, onEvidence);
      return result;
    },
    ...overrides,
  });
  return {
    executor,
    recorded,
    marked,
    seenDeps,
    seenTimeouts,
    sdk: () => sdkReport,
    capture: (file: string) => {
      sdkReport = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
    },
  };
}

const signal = new AbortController().signal;

describe('BrowserStackExecutor', () => {
  it('supports a BROWSERSTACK target with a manifest profile, nothing else', () => {
    const { executor } = setup();
    assert.ok(
      executor.supports({
        executor: 'BROWSERSTACK',
        engine: 'chromium',
        profileKey: 'bs-win11-chrome-latest',
      }),
    );
    assert.ok(
      !executor.supports({
        executor: 'BROWSERSTACK',
        engine: 'chromium',
        profileKey: 'bs-win10-ie',
      }),
    );
    assert.ok(!executor.supports({ executor: 'LOCAL', engine: 'chromium', profileKey: null }));
  });

  it('runs the SDK around the same Playwright command, records the session once and marks it', async () => {
    const { executor, recorded, marked, seenDeps, seenTimeouts } = setup();
    const done = await executor.execute({ claim: claim(), traceId: 't'.repeat(32) }, signal);
    assert.equal(done.status, 'COMPLETED_WITH_RESULTS');
    assert.ok(!done.caseResults.some((c) => c.status === 'FAILED' || c.status === 'TIMED_OUT'));

    const deps = seenDeps[0];
    assert.ok(deps);
    assert.equal(deps.cliPath, FAKE_SDK);
    assert.deepEqual(deps.argsPrefix, ['playwright']);
    assert.equal(deps.extraEnv?.BROWSERSTACK_USERNAME, USER);
    assert.equal(deps.extraEnv?.BROWSERSTACK_ACCESS_KEY, KEY);
    assert.ok(deps.secrets.includes(KEY), 'the access key is redacted from every output');
    // T7: the SDK's setup and the tunnel get their own allowance on top of the suite timeout.
    assert.deepEqual(seenTimeouts, [claim().timeoutMs + CLOUD_STARTUP_MS]);

    assert.deepEqual(recorded, [
      {
        attemptId: claim().attemptId,
        leaseToken: 'A'.repeat(43),
        buildId: BUILD,
        sessionId: SESSION,
      },
    ]);
    assert.deepEqual(marked, [
      { sessionId: SESSION, status: 'passed', reason: 'TestGrid: every case passed' },
    ]);
    assert.ok(
      !existsSync(path.join(DEFAULT_WORKER_ROOT, 'browserstack.yml')),
      'the yml is removed',
    );
  });

  it('hands the SDK the playwright command, browserstack.yml in its root, and credentials only in env', async () => {
    const { mkdtempSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const out = path.join(mkdtempSync(path.join(tmpdir(), 'tg-sdk-')), 'sdk.json');
    const { executor } = setup({
      run: (c, deps, s, e) =>
        executeAttempt(c, { ...deps, extraEnv: { ...deps.extraEnv, TG_FAKE_SDK_OUT: out } }, s, e),
    });
    await executor.execute({ claim: claim() }, signal);
    const seen = JSON.parse(readFileSync(out, 'utf8')) as {
      argv: string[];
      yml: string | null;
      username: string | null;
      hasAccessKey: boolean;
      cwd: string;
      npmOffline: string | null;
      nodeModulesLinked: boolean;
      suitesCopied: boolean;
      configDirFiles: { dir: string; wrapper: string | null; packageJson: boolean };
    };
    assert.deepEqual(seen.argv.slice(0, 2), ['playwright', 'test']);
    assert.ok(seen.argv.includes('--project=chromium'), seen.argv.join(' '));
    assert.equal(seen.yml, browserstackYml(profiles[0]!, claim().runId));
    assert.equal(seen.username, USER);
    assert.equal(seen.hasAccessKey, true);
    // T7: the SDK gets a wrapper config in its own (writable) folder, never the worker root's.
    // Same folder (cwd is the realpath; the folder itself is gone after the attempt).
    assert.equal(path.basename(seen.configDirFiles.dir), path.basename(seen.cwd));
    assert.match(path.basename(seen.cwd), /^tg-bs-/);
    assert.ok(seen.configDirFiles.packageJson);
    // T7: `npx playwright` finds the worker's pinned Playwright, and npm never fetches anything.
    assert.ok(seen.nodeModulesLinked, 'node_modules is linked into the attempt folder');
    assert.equal(seen.npmOffline, 'true');
    // T7: the tests live under the config's folder (a copy; Playwright resolves links).
    assert.ok(seen.suitesCopied, 'suites is copied into the attempt folder');
    assert.ok(
      seen.configDirFiles.wrapper?.includes('testDir: suites,'),
      seen.configDirFiles.wrapper ?? '',
    );
    assert.ok(
      seen.configDirFiles.wrapper?.includes('workers: 1,'),
      'one Playwright worker, one session',
    );
    const realConfig = JSON.stringify(path.join(DEFAULT_WORKER_ROOT, 'playwright.config.ts'));
    assert.ok(seen.configDirFiles.wrapper?.includes(realConfig), seen.configDirFiles.wrapper ?? '');
  });

  it('writes only documented keys, profile values and the run id into browserstack.yml', () => {
    const yml = browserstackYml(profiles[0]!, claim().runId);
    assert.equal(
      yml,
      [
        'framework: playwright',
        `buildName: "testgrid-${claim().runId}"`,
        'projectName: "testgrid"',
        'browserstackLocal: true',
        'platforms:',
        '  - os: "Windows"',
        '    osVersion: "11"',
        '    browserName: "chrome"',
        '    browserVersion: "latest"',
        '    playwrightConfigOptions:',
        '      name: "chromium"',
        '',
      ].join('\n'),
    );
    assert.ok(!yml.includes(KEY) && !yml.includes(USER));
    const webkit = browserstackYml(profiles[1]!, claim().runId);
    assert.ok(!webkit.includes('browserVersion'));
    assert.match(webkit, /browserName: "playwright-webkit"/);
  });

  it('marks the session failed when a case failed', async () => {
    const { executor, marked } = setup();
    const done = await executor.execute(
      { claim: claim({ fixture: { mode: 'PRODUCT_DEFECT', seed: 42 } }) },
      signal,
    );
    assert.ok(done.caseResults.some((c) => c.status === 'FAILED'));
    assert.deepEqual(marked, [
      { sessionId: SESSION, status: 'failed', reason: 'TestGrid: COMPLETED_WITH_RESULTS' },
    ]);
  });

  it('metadata that cannot be written never changes the result', async () => {
    const { executor } = setup({
      api: { recordExternalSession: () => Promise.reject(new Error('API down')) },
      rest: { markSession: () => Promise.reject(new Error('BrowserStack down')) },
    });
    const done = await executor.execute({ claim: claim() }, signal);
    assert.equal(done.status, 'COMPLETED_WITH_RESULTS');
  });

  describe('refuses with CONFIG before launching anything', () => {
    const refused = async (
      overrides: Partial<ConstructorParameters<typeof BrowserStackExecutor>[0]>,
      claimOverrides: Record<string, unknown>,
      message: RegExp,
    ) => {
      let ran = false;
      const { executor } = setup({
        ...overrides,
        run: () => {
          ran = true;
          return Promise.resolve({} as Completion);
        },
      });
      const done = await executor.execute({ claim: claim(claimOverrides) }, signal);
      assert.equal(done.status, 'INFRA_ERROR');
      assert.equal(done.workerError?.errorClass, 'CONFIG');
      assert.match(done.workerError?.message ?? '', message);
      assert.equal(ran, false);
      assert.ok(!(done.workerError?.message ?? '').includes(KEY));
    };

    it('past the daily budget (N45)', () =>
      refused(
        {},
        { cloudBudget: { sessionsToday: 5, maxPerDay: 4 } },
        /daily BrowserStack session budget is spent \(4 of 4/,
      ));
    it('at a zero budget', () =>
      refused({}, { cloudBudget: { sessionsToday: 1, maxPerDay: 0 } }, /budget is spent/));
    it('without a budget in the claim', () =>
      refused({}, { cloudBudget: null }, /no BrowserStack session budget/));
    it('without credentials', () =>
      refused(
        { credentials: null },
        {},
        /BROWSERSTACK_USERNAME and BROWSERSTACK_ACCESS_KEY are not set/,
      ));
    it('without the SDK in the image (N44)', () =>
      refused({ sdkCliPath: null }, {}, /SDK is not installed in this worker image/));
    it("when the claim engine is not the profile's", () =>
      refused({}, { engine: 'webkit' }, /not in this worker's manifest/));
  });
});

describe('readSessions', () => {
  it('keeps well-formed sessions once and drops the rest', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'tg-rs-')), 'sessions.jsonl');
    writeFileSync(
      file,
      [
        JSON.stringify({ hashed_id: SESSION, build_hashed_id: BUILD }),
        JSON.stringify({ hashed_id: SESSION, build_hashed_id: BUILD }),
        JSON.stringify({ hashed_id: '../etc', build_hashed_id: BUILD }),
        '{"partial":',
      ].join('\n'),
    );
    assert.deepEqual(readSessions(file), [{ buildId: BUILD, sessionId: SESSION }]);
    assert.deepEqual(readSessions(path.join(tmpdir(), 'no-such-file')), []);
  });
});

describe('resolveSdkCli (N44: the SDK lives only in the cloud image)', () => {
  it('is null when the SDK is not installed, and finds it under cloud-sdk', () => {
    const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'tg-sdk-')));
    try {
      writeFileSync(path.join(root, 'package.json'), '{}');
      assert.equal(resolveSdkCli(root), null);
      const pkg = path.join(root, 'cloud-sdk', 'node_modules', 'browserstack-node-sdk');
      mkdirSync(path.join(pkg, 'src', 'bin'), { recursive: true });
      writeFileSync(path.join(root, 'cloud-sdk', 'package.json'), '{}');
      writeFileSync(path.join(pkg, 'package.json'), '{"name":"browserstack-node-sdk"}');
      writeFileSync(path.join(pkg, 'src', 'bin', 'runner.js'), '');
      assert.equal(resolveSdkCli(root), path.join(pkg, 'src', 'bin', 'runner.js'));
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('is null for the default worker (no SDK in the workspace)', () => {
    assert.equal(resolveSdkCli(DEFAULT_WORKER_ROOT), null);
  });
});

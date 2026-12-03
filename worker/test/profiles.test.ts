import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { InvalidManifestError, loadManifest, loadProfiles } from '../src/manifest.ts';

// PRD-09 FR-3 (CONFLICT_REGISTER N39, N40): the manifest's cloud profile allowlist.

const SUITE = {
  suiteKey: 'mini',
  displayName: 'Mini',
  specFiles: ['suites/mini.spec.ts'],
  allowedEngines: ['chromium'],
  timeoutMs: 60000,
  playwrightRetries: 0,
  baseUrlRef: 'DEMO_SHOP_INTERNAL',
  fixtureModes: ['PASS'],
  cases: [{ caseKey: 'x', title: 'x', tag: '@x', critical: false }],
};

const CHROME = {
  profileKey: 'bs-win11-chrome-latest',
  provider: 'BROWSERSTACK',
  displayName: 'Windows 11 · Chrome latest',
  engine: 'chromium',
  os: 'Windows',
  osVersion: '11',
  browserName: 'chrome',
  browserVersion: 'latest',
};

function workerDir(profiles: unknown[] | undefined): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'tg-profiles-'));
  mkdirSync(path.join(dir, 'manifest'));
  mkdirSync(path.join(dir, 'suites'));
  writeFileSync(path.join(dir, 'suites', 'mini.spec.ts'), "test('x', () => {});\n");
  writeFileSync(
    path.join(dir, 'manifest', 'suites.json'),
    JSON.stringify({ schemaVersion: 1, suites: [SUITE], ...(profiles ? { profiles } : {}) }),
  );
  return dir;
}

function rejects(profiles: unknown[], message: RegExp): void {
  assert.throws(
    () => loadProfiles(workerDir(profiles)),
    (e: unknown) => e instanceof InvalidManifestError && message.test(e.message),
  );
}

describe('loadProfiles', () => {
  it('loads the repository profiles in manifest order', () => {
    const profiles = loadProfiles();
    assert.deepEqual(
      profiles.map((p) => [p.profileKey, p.engine, p.browserName]),
      [
        ['bs-win11-chrome-latest', 'chromium', 'chrome'],
        ['bs-mac-safari-latest', 'webkit', 'playwright-webkit'],
      ],
    );
  });

  it('is empty when the manifest has none, and profiles never change a suite revision', () => {
    assert.deepEqual(loadProfiles(workerDir(undefined)), []);
    const without = loadManifest(workerDir(undefined))[0]?.revision;
    const withProfiles = loadManifest(workerDir([CHROME]))[0]?.revision;
    assert.ok(without);
    assert.equal(withProfiles, without);
  });

  it('refuses a duplicate key, a browser that drives another engine, and a stray version', () => {
    rejects([CHROME, CHROME], /duplicate profileKey/);
    rejects([{ ...CHROME, engine: 'webkit' }], /chrome drives chromium, not webkit/);
    rejects(
      [{ ...CHROME, browserName: 'playwright-webkit', engine: 'webkit' }],
      /browserVersion applies only to chrome and edge/,
    );
  });

  it('refuses raw capabilities and anything off the schema', () => {
    rejects([{ ...CHROME, 'browserstack.local': true }], /does not match the manifest schema/);
    rejects([{ ...CHROME, profileKey: 'win11-chrome' }], /does not match the manifest schema/);
    rejects([{ ...CHROME, os: 'Linux' }], /does not match the manifest schema/);
    rejects(
      [{ ...CHROME, browserVersion: 'nightly; rm -rf /' }],
      /does not match the manifest schema/,
    );
    rejects([{ ...CHROME, provider: 'SAUCE' }], /does not match the manifest schema/);
  });
});

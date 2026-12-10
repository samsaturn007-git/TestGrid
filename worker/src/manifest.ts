import { createHash } from 'node:crypto';
import { closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { canonicalJson } from './canonical-json.ts';

// Worker-side manifest loader (contracts §10, PRD-03 FR-1). The API validates the same
// file at startup; the worker repeats every check because it is the process that turns
// manifest entries into Playwright arguments, so it must not trust an unchecked file.

export type Engine = 'chromium' | 'firefox' | 'webkit';
export const ENGINES: readonly Engine[] = ['chromium', 'firefox', 'webkit'];

export interface ManifestCase {
  caseKey: string;
  title: string;
  tag: string;
  critical: boolean;
  expectedDurationMs?: number;
  /** PRD-11 FR-5 (N55): a synthetic benchmark case's duration class. */
  durationClass?: 'S' | 'M' | 'L' | 'XL';
}

export interface ManifestSuite {
  suiteKey: string;
  displayName: string;
  enabled?: boolean;
  specFiles: string[];
  allowedEngines: Engine[];
  timeoutMs: number;
  playwrightRetries: number;
  /** PRD-11 (N62): Playwright's --workers for this suite; absent leaves the config's default. */
  playwrightWorkers?: number;
  baseUrlRef: 'DEMO_SHOP_INTERNAL';
  fixtureModes: string[];
  cases: ManifestCase[];
}

export interface LoadedSuite {
  suite: ManifestSuite;
  revision: string;
}

export class InvalidManifestError extends Error {
  override name = 'InvalidManifestError';
}

const REVISION_PREFIX = 'testgrid-suite-revision/v1\n';
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_REPORTED_ERRORS = 20;

export const DEFAULT_WORKER_ROOT = fileURLToPath(new URL('..', import.meta.url));
export const DEFAULT_SCHEMA_PATH = fileURLToPath(
  new URL('../../packages/contracts/schema/suite-manifest.schema.json', import.meta.url),
);

function readBounded(file: string, what: string): Buffer {
  // PRD-12 (CodeQL js/file-system-race): the size check and the read use one descriptor.
  let fd: number;
  try {
    fd = openSync(file, 'r');
  } catch {
    throw new InvalidManifestError(`${what} ${file} does not exist`);
  }
  try {
    if (fstatSync(fd).size > MAX_FILE_BYTES) {
      throw new InvalidManifestError(`${what} ${file} is larger than 1 MiB`);
    }
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

function sha256Hex(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Reads the manifest and checks it against the JSON Schema; the callers check the rest. */
function readValidated(
  workerRoot: string,
  schemaPath: string,
): { root: string; file: string; tree: unknown } {
  const root = realpathSync(workerRoot);
  const file = path.join(root, 'manifest', 'suites.json');
  const schema = JSON.parse(readBounded(schemaPath, 'manifest schema').toString('utf8')) as object;

  let tree: unknown;
  try {
    tree = JSON.parse(readBounded(file, 'manifest').toString('utf8'));
  } catch (e) {
    if (e instanceof InvalidManifestError) throw e;
    throw new InvalidManifestError(`${file} is not valid JSON`);
  }

  const ajv = new Ajv2020({ allErrors: true, strict: true });
  const validate = ajv.compile(schema);
  if (!validate(tree)) {
    const errors = validate.errors ?? [];
    const details = errors
      .slice(0, MAX_REPORTED_ERRORS)
      .map((e) => `  ${e.instancePath || '/'}: ${e.message ?? 'invalid'}`)
      .join('\n');
    throw new InvalidManifestError(
      `${file} does not match the manifest schema (${errors.length} errors):\n${details}`,
    );
  }
  return { root, file, tree };
}

export function loadManifest(
  workerRoot: string = DEFAULT_WORKER_ROOT,
  schemaPath: string = DEFAULT_SCHEMA_PATH,
): LoadedSuite[] {
  const { root, file, tree } = readValidated(workerRoot, schemaPath);
  // The schema just proved the shape; the rest are rules JSON Schema can't express.
  const manifest = tree as { suites: ManifestSuite[] };
  const seenSuites = new Set<string>();
  const suitesDir = realpathSync(path.join(root, 'suites'));

  return manifest.suites.map((suite, i) => {
    const where = `${file} $.suites[${i}] (${suite.suiteKey})`;
    if (seenSuites.has(suite.suiteKey)) {
      throw new InvalidManifestError(`${file}: duplicate suiteKey ${suite.suiteKey}`);
    }
    seenSuites.add(suite.suiteKey);

    const seenCases = new Set<string>();
    for (const c of suite.cases) {
      if (seenCases.has(c.caseKey)) {
        throw new InvalidManifestError(`${where}: duplicate caseKey ${c.caseKey}`);
      }
      seenCases.add(c.caseKey);
      if (c.tag !== `@${c.caseKey}`) {
        throw new InvalidManifestError(
          `${where}: case ${c.caseKey} must have tag @${c.caseKey}, not ${c.tag}`,
        );
      }
    }

    let input = REVISION_PREFIX + canonicalJson(suite) + '\n';
    for (const spec of suite.specFiles) {
      input += `${spec}\n${sha256Hex(readSpec(where, root, suitesDir, spec))}\n`;
    }
    return { suite, revision: sha256Hex(input).slice(0, 12) };
  });
}

function readSpec(where: string, root: string, suitesDir: string, spec: string): Buffer {
  let real: string;
  try {
    real = realpathSync(path.join(root, spec));
  } catch {
    throw new InvalidManifestError(`${where}: spec file ${spec} does not exist`);
  }
  // The schema forbids "..", but a symlink could still lead outside suites/; compare real paths.
  if (!real.startsWith(suitesDir + path.sep) || !lstatSync(real).isFile()) {
    throw new InvalidManifestError(
      `${where}: spec file ${spec} must be a regular file inside ${suitesDir}`,
    );
  }
  return readBounded(real, 'spec file');
}

/** A PRD-09 capability profile (CONFLICT_REGISTER N39, N40). */
export interface Profile {
  profileKey: string;
  provider: 'BROWSERSTACK';
  displayName: string;
  /** The Playwright engine the profile drives: used to launch it, never to label it. */
  engine: Engine;
  os: 'Windows' | 'OS X';
  osVersion: string;
  browserName:
    'chrome' | 'edge' | 'playwright-chromium' | 'playwright-firefox' | 'playwright-webkit';
  browserVersion?: string;
}

const ENGINE_OF_BROWSER: Record<Profile['browserName'], Engine> = {
  chrome: 'chromium',
  edge: 'chromium',
  'playwright-chromium': 'chromium',
  'playwright-firefox': 'firefox',
  'playwright-webkit': 'webkit',
};

/**
 * The manifest's cloud profiles, with the checks the API also makes: unique keys, a browser that
 * drives the declared engine, and a version only for the branded browsers that take one.
 */
export function loadProfiles(
  workerRoot: string = DEFAULT_WORKER_ROOT,
  schemaPath: string = DEFAULT_SCHEMA_PATH,
): Profile[] {
  const { file, tree } = readValidated(workerRoot, schemaPath);
  const profiles = (tree as { profiles?: Profile[] }).profiles ?? [];
  const seen = new Set<string>();
  for (const p of profiles) {
    const where = `${file} profile ${p.profileKey}`;
    if (seen.has(p.profileKey)) throw new InvalidManifestError(`${where}: duplicate profileKey`);
    seen.add(p.profileKey);
    const engine = ENGINE_OF_BROWSER[p.browserName];
    if (p.engine !== engine) {
      throw new InvalidManifestError(
        `${where}: browserName ${p.browserName} drives ${engine}, not ${p.engine}`,
      );
    }
    const branded = p.browserName === 'chrome' || p.browserName === 'edge';
    if (!branded && p.browserVersion !== undefined) {
      throw new InvalidManifestError(
        `${where}: browserVersion applies only to chrome and edge, not ${p.browserName}`,
      );
    }
  }
  return profiles;
}

export function suiteByKey(suites: readonly LoadedSuite[], suiteKey: string): LoadedSuite {
  const found = suites.find((s) => s.suite.suiteKey === suiteKey);
  if (!found) throw new InvalidManifestError(`suite ${suiteKey} is not in the manifest`);
  return found;
}

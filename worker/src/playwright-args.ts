import path from 'node:path';
import type { Engine, ManifestSuite } from './manifest.ts';

// FR-5: the Playwright command line is built only from manifest data. The claim supplies
// keys (engine, case keys), each looked up in the manifest; nothing from the claim is
// copied into an argument, and the result is a typed argv for spawn(), never a shell string.

export class ArgumentError extends Error {
  override name = 'ArgumentError';
}

export interface ShardInput {
  mode: 'PLAYWRIGHT_NATIVE' | 'DURATION_BALANCED';
  index: number;
  count: number;
}

export interface ArgsInput {
  suite: ManifestSuite;
  engine: string;
  caseKeys: readonly string[];
  configPath: string;
  outputDir: string;
  /** PRD-11 FR-3; null or absent for an unsharded run. */
  shard?: ShardInput | null;
  /**
   * PRD-12 FR-5: the worker's own trace reporter (an absolute path inside the image), added after
   * `json` only when tracing is on. Never from a claim.
   */
  traceReporter?: string;
}

const SPEC_FILE = /^suites\/([a-z0-9-]+\/)*[a-z0-9-]+\.spec\.ts$/;
const TAG = /^@[a-z0-9]+(-[a-z0-9]+)*$/;

// Escapes only characters that are special outside a character class, so the pattern is
// valid with or without the regex `u` flag.
function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * --grep matches "<title path> <tags>", so each tag is anchored on whitespace: @cart-total
 * must not also select a future @cart-total-v2. O(c) in the number of claimed cases.
 */
export function grepFor(tags: readonly string[]): string {
  return `(^|\\s)(${tags.map(escapeRegex).join('|')})(\\s|$)`;
}

export function buildPlaywrightArgs(input: ArgsInput): string[] {
  const { suite, engine, caseKeys } = input;
  if (!(suite.allowedEngines as readonly string[]).includes(engine)) {
    throw new ArgumentError(`engine ${engine} is not allowed for suite ${suite.suiteKey}`);
  }
  if (caseKeys.length === 0) {
    throw new ArgumentError('a claim must name at least one case');
  }
  const byKey = new Map(suite.cases.map((c) => [c.caseKey, c]));
  const tagOf = (key: string): string => {
    const found = byKey.get(key);
    if (!found) throw new ArgumentError(`case ${key} is not in suite ${suite.suiteKey}`);
    if (!TAG.test(found.tag)) throw new ArgumentError(`case ${key} has an invalid tag`);
    return found.tag;
  };
  const claimedTags = caseKeys.map(tagOf);
  if (new Set(caseKeys).size !== caseKeys.length) {
    throw new ArgumentError('duplicate case key in claim');
  }
  const shard = input.shard ?? null;
  if (
    shard &&
    !(
      Number.isInteger(shard.index) &&
      Number.isInteger(shard.count) &&
      shard.count >= 1 &&
      shard.count <= 4 &&
      shard.index >= 0 &&
      shard.index < shard.count
    )
  ) {
    throw new ArgumentError('invalid shard');
  }
  // PLAYWRIGHT_NATIVE (N56): Playwright splits the whole suite itself, so the grep selects every
  // case and --shard picks this shard's part; the claim lists what that part should be, and the
  // attempt checks the report against it. Otherwise the grep selects exactly the claimed cases.
  const native = shard?.mode === 'PLAYWRIGHT_NATIVE';
  const tags = native ? suite.cases.map((c) => tagOf(c.caseKey)) : claimedTags;
  for (const spec of suite.specFiles) {
    if (!SPEC_FILE.test(spec)) throw new ArgumentError(`invalid spec path ${spec}`);
  }
  if (
    suite.playwrightWorkers !== undefined &&
    !(
      Number.isInteger(suite.playwrightWorkers) &&
      suite.playwrightWorkers >= 1 &&
      suite.playwrightWorkers <= 4
    )
  ) {
    throw new ArgumentError('playwrightWorkers must be 1 … 4');
  }
  const reporters = ['json'];
  if (input.traceReporter !== undefined) {
    if (
      !/^\/[A-Za-z0-9_./-]+\/otel-reporter\.ts$/.test(input.traceReporter) ||
      input.traceReporter.split('/').includes('..')
    ) {
      throw new ArgumentError('invalid trace reporter path');
    }
    reporters.push(input.traceReporter);
  }
  for (const p of [input.configPath, input.outputDir]) {
    if (!path.isAbsolute(p)) throw new ArgumentError(`${p} must be an absolute path`);
  }
  return [
    'test',
    `--config=${input.configPath}`,
    `--project=${engine as Engine}`,
    `--reporter=${reporters.join(',')}`,
    `--output=${input.outputDir}`,
    `--retries=${suite.playwrightRetries}`,
    // N62: a synthetic benchmark suite runs one test at a time, so one session is one browser.
    ...(suite.playwrightWorkers === undefined ? [] : [`--workers=${suite.playwrightWorkers}`]),
    `--grep=${grepFor(tags)}`,
    ...(native && shard ? [`--shard=${shard.index + 1}/${shard.count}`] : []),
    // Positional filters are regexes over the file path; anchor them at the end.
    ...suite.specFiles.map((spec) => `${escapeRegex(spec)}$`),
  ];
}

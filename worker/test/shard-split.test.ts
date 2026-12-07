import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { describe, it } from 'node:test';
import { promisify } from 'node:util';
import { loadManifest } from '../src/manifest.ts';
import { grepFor } from '../src/playwright-args.ts';

// PRD-11 FR-3, CONFLICT_REGISTER N56: the API reproduces Playwright's --shard split as contiguous
// slices of the manifest order, ⌊c/n⌋ cases each and one more for the first c mod n shards
// (ShardPlanner.playwrightNative). This asks the pinned Playwright itself, with --list (no browser
// starts), for every suite and 1–4 shards, the way the worker runs a native shard: --grep over
// every case of the suite, --project=chromium, the suite's spec files.
const run = promisify(execFile);
const workerRoot = path.join(import.meta.dirname, '..');
const cli = path.join(workerRoot, 'node_modules', '@playwright', 'test', 'cli.js');

interface ListNode {
  specs?: { tags: string[]; tests: unknown[] }[];
  suites?: ListNode[];
}

async function listed(specFiles: string[], tags: string[], shard: string): Promise<string[]> {
  const { stdout } = await run(
    process.execPath,
    [
      cli,
      'test',
      '--list',
      '--reporter=json',
      '--project=chromium',
      `--grep=${grepFor(tags)}`,
      ...(shard ? [`--shard=${shard}`] : []),
      ...specFiles.map((s) => `${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`),
    ],
    { cwd: workerRoot, maxBuffer: 16 * 1024 * 1024 },
  );
  const out: string[] = [];
  const walk = (node: ListNode): void => {
    for (const spec of node.specs ?? []) {
      const key = (spec.tags[0] ?? '').replace(/^@/, '');
      out.push(...spec.tests.map(() => key));
    }
    for (const child of node.suites ?? []) walk(child);
  };
  for (const s of (JSON.parse(stdout) as { suites: ListNode[] }).suites) walk(s);
  return out;
}

/** The rule the API implements: contiguous slices, the remainder to the first shards. */
function slices(ordered: string[], n: number): string[][] {
  const base = Math.floor(ordered.length / n);
  const extra = ordered.length % n;
  const out: string[][] = [];
  let from = 0;
  for (let i = 0; i < n; i++) {
    const size = base + (i < extra ? 1 : 0);
    out.push(ordered.slice(from, from + size));
    from += size;
  }
  return out;
}

describe('Playwright --shard split (N56)', () => {
  for (const { suite } of loadManifest().values()) {
    const ordered = suite.cases.map((c) => c.caseKey);
    const tags = suite.cases.map((c) => c.tag);

    it(`${suite.suiteKey}: the manifest order is Playwright's test order`, async () => {
      assert.deepEqual(await listed(suite.specFiles, tags, ''), ordered);
    });

    for (let n = 1; n <= Math.min(4, ordered.length); n++) {
      it(`${suite.suiteKey}: --shard=i/${n} gives the API's slices`, async () => {
        const expected = slices(ordered, n);
        const actual = await Promise.all(
          expected.map((_, i) => listed(suite.specFiles, tags, `${i + 1}/${n}`)),
        );
        assert.deepEqual(actual, expected);
        // SHD-001 for the native split: every case in exactly one shard.
        assert.deepEqual(actual.flat().sort(), [...ordered].sort());
      });
    }
  }
});

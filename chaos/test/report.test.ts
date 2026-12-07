import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  causeOf,
  median,
  REPORT_ID,
  reportDir,
  scoreboardMarkdown,
  summarize,
  type Iteration,
} from '../src/report.ts';
import type { InvariantResult } from '../src/validate.ts';

const held = (): InvariantResult[] =>
  (['I1', 'I2', 'I3', 'I4', 'I5', 'I6', 'I7', 'I8', 'I9'] as const).map((invariant) => ({
    invariant,
    title: invariant,
    ok: true,
    violatingRows: [],
  }));

function iteration(n: number, overrides: Partial<Iteration> = {}): Iteration {
  return {
    drill: 'd01-worker-kill-claimed',
    iteration: n,
    ok: true,
    checks: [{ name: 'attempt 1 kept', ok: true, detail: 'ABANDONED' }],
    before: held(),
    after: held(),
    runs: [],
    recoveryMs: [30_000 + n * 1000],
    error: null,
    seconds: 40,
    startedAt: '2026-12-07T10:00:00.000Z',
    ...overrides,
  };
}

describe('summarize (FR-4, AC-4)', () => {
  it('counts passes, recovery median and max, and agrees when every repeat has the same invariants', () => {
    const [s] = summarize([iteration(1), iteration(2), iteration(3)]);
    assert.equal(s?.passed, 3);
    assert.deepEqual(s?.recoveryMs, { median: 32_000, max: 33_000 });
    assert.equal(s?.consistent, true);
    assert.deepEqual(s?.violations, {});
  });

  it('reports a violated invariant, an inconsistent repeat and the failure with its cause', () => {
    const broken = held().map((i) =>
      i.invariant === 'I4' ? { ...i, ok: false, violatingRows: [{ attempt_id: 'a1' }] } : i,
    );
    const [s] = summarize([iteration(1), iteration(2, { ok: false, after: broken })]);
    assert.equal(s?.passed, 1);
    assert.deepEqual(s?.violations, { I4: 1 });
    assert.equal(s?.consistent, false);
    assert.match(s?.failures[0]?.cause ?? '', /^I4 .*a1/);
  });
});

describe('causeOf', () => {
  it('prefers the phase error, then the first failed check', () => {
    assert.equal(causeOf(iteration(1, { error: 'wait: timed out' })), 'wait: timed out');
    assert.equal(
      causeOf(iteration(1, { checks: [{ name: 'one attempt', ok: false, detail: '2 attempts' }] })),
      'one attempt: 2 attempts',
    );
  });
});

describe('median', () => {
  it('handles odd, even and empty', () => {
    assert.equal(median([3, 1, 2]), 2);
    assert.equal(median([4, 1, 2, 3]), 3);
    assert.equal(median([]), null);
  });
});

describe('the report folder (FR-5, N47)', () => {
  it('is the date, then date-2, date-3 … and always matches the id pattern the API serves', () => {
    const base = mkdtempSync(path.join(tmpdir(), 'tg-chaos-'));
    try {
      const first = reportDir(base, '2026-12-07');
      assert.equal(first.id, '2026-12-07');
      mkdirSync(first.dir);
      assert.equal(reportDir(base, '2026-12-07').id, '2026-12-07-2');
      for (const id of ['2026-12-07', '2026-12-07-2', '2026-12-07-123'])
        assert.match(id, REPORT_ID);
      for (const id of ['../x', '2026-12-07/..', '2026-12-7', '2026-12-07-1234']) {
        assert.doesNotMatch(id, REPORT_ID);
      }
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  });
});

describe('scoreboardMarkdown (FR-5)', () => {
  it('has the table, the failures with causes and the environment block', () => {
    const md = scoreboardMarkdown({
      id: '2026-12-07',
      command: 'make chaos DRILL=d01 REPEAT=2',
      environment: { CPU: 'Apple M4, 10 cores', RAM: '16 GiB' },
      summaries: summarize([iteration(1), iteration(2, { ok: false, error: 'wait: timed out' })]),
      startedAt: '2026-12-07T10:00:00Z',
      finishedAt: '2026-12-07T10:02:00Z',
    });
    assert.match(
      md,
      /\| `d01-worker-kill-claimed` \| 1\/2 \| all held \| yes \| 31\.5 s \| 32\.0 s \|/,
    );
    assert.match(md, /- `d01-worker-kill-claimed` #2: wait: timed out/);
    assert.match(md, /\| CPU \| Apple M4, 10 cores \|/);
  });
});

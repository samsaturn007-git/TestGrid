import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  CSV_FIELDS,
  csvField,
  csvHeader,
  measure,
  median,
  percentile,
  strategyOrder,
} from '../src/metrics.ts';

describe('benchmark metrics (ARCHITECTURE §11)', () => {
  it('the CSV header is exactly the field list in SYSTEM_TEST_MATRIX.md', () => {
    const doc = readFileSync(
      path.join(import.meta.dirname, '..', '..', 'docs', 'SYSTEM_TEST_MATRIX.md'),
      'utf8',
    );
    const listed = /## Required benchmark CSV fields \(PRD-11\)\s+`([^`]+)`/.exec(doc)?.[1];
    assert.ok(listed, 'the field list is in the doc');
    const fields = listed.split(',').map((f) => f.trim().replace(/\(.*\)$/, ''));
    assert.deepEqual([...CSV_FIELDS], fields);
    assert.equal(csvHeader(), fields.join(',') + '\n');
  });

  it('nearest-rank percentiles and the lower median', () => {
    const xs = [5, 1, 4, 2, 3, 10, 9, 8, 7, 6];
    assert.equal(percentile(xs, 95), 10);
    assert.equal(percentile(xs, 50), 5);
    assert.equal(percentile(xs, 0), 1);
    assert.equal(percentile([], 50), null);
    assert.equal(median(xs), 5);
    assert.equal(median([3, 1, 2]), 2);
    assert.throws(() => percentile(xs, 101));
  });

  it('makespan, queue waits and utilization of one execution', () => {
    // Cap 2. A: queued 0, claimed 0, done 10; B: queued 0, claimed 4, done 8; C: queued 2,
    // claimed 8, done 14. Window 0 … 14, slot-time 10 + 4 + 6 = 20 of 2 × 14 = 28.
    const m = measure(
      [
        { queuedAt: 0, firstClaimedAt: 0, finishedAt: 10, status: 'PASSED' },
        { queuedAt: 0, firstClaimedAt: 4, finishedAt: 8, status: 'PASSED' },
        { queuedAt: 2, firstClaimedAt: 8, finishedAt: 14, status: 'FAILED' },
      ],
      [
        { claimedAt: 0, finishedAt: 10 },
        { claimedAt: 4, finishedAt: 8 },
        { claimedAt: 8, finishedAt: 14 },
        // A gate run that held a slot from before the window until 3: only 0 … 3 counts.
        { claimedAt: -5, finishedAt: 3 },
      ],
      2,
    );
    assert.equal(m.makespanMs, 14);
    assert.equal(m.medianQueueWaitMs, 4);
    assert.equal(m.p95QueueWaitMs, 6);
    assert.equal(m.utilization, 23 / 28);
    assert.equal(m.failures, 1);
  });

  it('refuses to measure an unfinished execution', () => {
    assert.throws(
      () =>
        measure([{ queuedAt: 0, firstClaimedAt: 0, finishedAt: null, status: 'RUNNING' }], [], 1),
      /has not finished/,
    );
  });

  it('quotes CSV fields only when needed', () => {
    assert.equal(csvField('plain'), 'plain');
    assert.equal(csvField('a, b'), '"a, b"');
    assert.equal(csvField('say "hi"'), '"say ""hi"""');
    assert.equal(csvField(null), '');
  });

  it('alternates the strategy order trial by trial', () => {
    assert.deepEqual(strategyOrder(['FIFO', 'LPT'], 1), ['FIFO', 'LPT']);
    assert.deepEqual(strategyOrder(['FIFO', 'LPT'], 2), ['LPT', 'FIFO']);
  });
});

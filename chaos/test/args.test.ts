import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseArgs } from '../src/args.ts';
import { waitFor } from '../src/wait.ts';
import { DRILLS } from '../drills/index.ts';

const KNOWN = ['d01-worker-kill-claimed', 'd02-worker-kill-running', 'd10-browser-launch-failure'];

describe('parseArgs (FR-4)', () => {
  it('defaults to every drill, ten times', () => {
    assert.deepEqual(parseArgs([], KNOWN), { drills: KNOWN, repeat: 10, list: false });
  });

  it('names a drill by its number or its full id', () => {
    assert.deepEqual(parseArgs(['--drill', 'd02'], KNOWN).drills, ['d02-worker-kill-running']);
    assert.deepEqual(parseArgs(['--drill', 'd10-browser-launch-failure', '--repeat', '3'], KNOWN), {
      drills: ['d10-browser-launch-failure'],
      repeat: 3,
      list: false,
    });
    assert.deepEqual(parseArgs(['--drill', 'd10,d01'], KNOWN).drills, [
      'd10-browser-launch-failure',
      'd01-worker-kill-claimed',
    ]);
    // `d1` is not a prefix of `d10-…` by accident: a drill is matched up to its dash.
    assert.throws(() => parseArgs(['--drill', 'd1'], KNOWN), /unknown drill/);
  });

  it('refuses unknown drills, odd repeat counts and stray arguments', () => {
    assert.throws(() => parseArgs(['--drill', 'd99'], KNOWN), /unknown drill/);
    assert.throws(() => parseArgs(['--drill', 'd01,d99'], KNOWN), /unknown drill "d99"/);
    for (const n of ['0', '101', '2.5', 'x']) {
      assert.throws(() => parseArgs(['--repeat', n], KNOWN), /--repeat/);
    }
    assert.throws(() => parseArgs(['--rm'], KNOWN), /unknown argument/);
  });
});

describe('waitFor', () => {
  it('returns the first defined value and gives up at the deadline, naming what it waited for', async () => {
    let n = 0;
    assert.equal(
      await waitFor('n to reach 3', () => (++n >= 3 ? n : undefined), {
        timeoutMs: 1000,
        intervalMs: 1,
      }),
      3,
    );
    await assert.rejects(
      waitFor('never', () => undefined, { timeoutMs: 20, intervalMs: 5 }),
      /timed out after 20 ms waiting for never/,
    );
  });
});

describe('the drill catalogue (FR-2)', () => {
  it('has unique ids in the catalogue form, each with a fault and an expectation', () => {
    const ids = DRILLS.map((d) => d.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const d of DRILLS) {
      assert.match(d.id, /^d(0[1-9]|10)-[a-z0-9]+(-[a-z0-9]+)*$/, 'the markers hook accepts it');
      assert.ok(d.fault.length > 0 && d.expected.length > 0, d.id);
    }
    assert.deepEqual(ids, [
      'd01-worker-kill-claimed',
      'd02-worker-kill-running',
      'd03-duplicate-delivery',
      'd04-complete-before-ack-crash',
      'd05-broker-restart',
      'd06-api-restart',
      'd07-zombie-worker',
      'd08-artifact-store-down',
      'd09-postgres-restart',
      'd10-browser-launch-failure',
    ]);
  });
});

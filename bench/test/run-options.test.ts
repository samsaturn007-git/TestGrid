import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { onBattery, parseOptions } from '../src/run.ts';

describe('bench/run.ts options', () => {
  it('defaults to every experiment, 5 trials, caps 1–3, all mixtures, seed 42, warm', () => {
    const o = parseOptions([]);
    assert.deepEqual(o.experiments, ['A', 'B', 'observed']);
    assert.equal(o.trials, 5);
    assert.deepEqual(o.caps, [1, 2, 3]);
    assert.deepEqual(o.mixtures, ['uniform', 'heavy-tailed', 'all-equal']);
    assert.equal(o.seed, 42);
    assert.equal(o.browserState, 'warm');
    assert.equal(o.agingWeight, 0.5);
  });

  it('--quick is one trial of cap 2 heavy-tailed and the 3-shard B cells', () => {
    const o = parseOptions(['--quick']);
    assert.deepEqual(
      [o.trials, o.caps, o.mixtures, o.experiments],
      [1, [2], ['heavy-tailed'], ['A', 'B']],
    );
  });

  it('refuses unknown or out-of-range arguments', () => {
    for (const bad of [
      ['--nope'],
      ['--caps', '4'],
      ['--mixtures', 'bimodal'],
      ['--experiment', 'C'],
      ['--aging-weight', '0'],
      ['--trials', '0'],
      ['--seed', '-1'],
      ['--browser-state', 'lukewarm'],
      ['--trials'],
    ]) {
      assert.throws(() => parseOptions(bad), Error, bad.join(' '));
    }
  });

  it('recognises macOS battery power, and --allow-battery overrides the refusal', () => {
    assert.equal(onBattery("Now drawing from 'Battery Power'\n -InternalBattery-0 94%"), true);
    assert.equal(onBattery("Now drawing from 'AC Power'\n -InternalBattery-0 100%"), false);
    assert.equal(onBattery(''), false);
    assert.equal(parseOptions(['--allow-battery']).allowBattery, true);
    assert.equal(parseOptions([]).allowBattery, false);
  });
});

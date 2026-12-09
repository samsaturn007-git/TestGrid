import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CLASS_MS,
  MIXTURES,
  RUNS_PER_TRIAL,
  SHARDING_MIX,
  differences,
  generate,
} from '../src/workload.ts';

describe('synthetic workload (PRD-11 FR-5, N55)', () => {
  it('the committed files regenerate byte for byte from seed 42', async () => {
    assert.deepEqual(await differences(42), []);
  });

  it('is a pure function of the seed', () => {
    assert.deepEqual(generate(7), generate(7));
    assert.notDeepEqual(generate(7).workload.mixtures, generate(8).workload.mixtures);
    assert.throws(() => generate(-1));
    assert.throws(() => generate(1.5));
  });

  it('every mixture has its fixed class counts, in a seeded order', () => {
    for (const seed of [1, 42, 2 ** 31 - 1]) {
      const { mixtures } = generate(seed).workload;
      for (const [name, counts] of Object.entries(MIXTURES)) {
        const runs = mixtures[name] ?? [];
        assert.equal(runs.length, RUNS_PER_TRIAL, name);
        for (const [c, n] of Object.entries(counts)) {
          assert.equal(runs.filter((x) => x === c).length, n, `${name} ${c}`);
        }
      }
    }
  });

  it('the sharding suite has its class mix and predictions equal to the class durations', () => {
    const g = generate(42);
    const suite = g.suites.find((s) => s.suiteKey === 'synthetic-duration');
    assert.ok(suite);
    const total = Object.values(SHARDING_MIX).reduce((a, b) => a + b, 0);
    assert.equal(suite.cases.length, total);
    for (const c of suite.cases) assert.equal(c.expectedDurationMs, CLASS_MS[c.durationClass]);
    assert.deepEqual(
      suite.cases.map((c) => c.durationClass),
      g.workload.shardingSuite.classes,
    );
    // One test at a time, and room for all of them in one attempt.
    assert.equal(suite.playwrightWorkers, 1);
    const work = suite.cases.reduce((s, c) => s + c.expectedDurationMs, 0);
    assert.ok(suite.timeoutMs > work, `${suite.timeoutMs} > ${work}`);
  });

  it('the specs only call the slow fixture with their class, never a number', () => {
    for (const [file, text] of generate(42).specs) {
      assert.match(file, /^suites\/synthetic\/synthetic-[a-z]+\.spec\.ts$/);
      for (const m of text.matchAll(/__fixture\/slow\?([^'"]+)/g)) {
        assert.match(m[1] ?? '', /^class=(S|M|L|XL)$/);
      }
    }
  });
});

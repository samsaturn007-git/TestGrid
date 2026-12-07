import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { changedTerminals, runAggregate } from '../src/validate.ts';

// The validator's pure parts (PRD-10 FR-3). The SQL checks are proven against planted violations
// in a throwaway database copy by `make chaos-selftest`.

const t = (status: string, attemptCount = 1) => ({ status, attemptCount });

describe('runAggregate (contracts §2.3, I6)', () => {
  it('while not every target is terminal: RUNNING if any was ever claimed, else QUEUED', () => {
    assert.equal(runAggregate([t('QUEUED', 0), t('QUEUED', 0)]), 'QUEUED');
    assert.equal(runAggregate([t('QUEUED', 0), t('CLAIMED', 1)]), 'RUNNING');
    // Requeued after a lease expiry: QUEUED, but it has an attempt.
    assert.equal(runAggregate([t('QUEUED', 1)]), 'RUNNING');
    // INFRA_ERROR without a claim (all dispatches lost) doesn't count as claimed.
    assert.equal(runAggregate([t('INFRA_ERROR', 0), t('QUEUED', 0)]), 'QUEUED');
    assert.equal(runAggregate([t('PASSED'), t('QUEUED', 0)]), 'RUNNING');
  });

  it('once every target is terminal: FAILED > TIMED_OUT > INFRA_ERROR > CANCELLED > PASSED', () => {
    assert.equal(runAggregate([t('PASSED'), t('PASSED')]), 'PASSED');
    assert.equal(runAggregate([t('PASSED'), t('FAILED'), t('INFRA_ERROR')]), 'FAILED');
    assert.equal(runAggregate([t('TIMED_OUT'), t('INFRA_ERROR')]), 'TIMED_OUT');
    assert.equal(runAggregate([t('CANCELLED'), t('INFRA_ERROR', 0)]), 'INFRA_ERROR');
    assert.equal(runAggregate([t('CANCELLED', 0), t('PASSED')]), 'CANCELLED');
  });

  it('refuses a run without targets', () => {
    assert.throws(() => runAggregate([]), /at least one target/);
  });
});

describe('changedTerminals (I2)', () => {
  it('names every terminal row whose status moved or that disappeared', () => {
    assert.deepEqual(
      changedTerminals(
        { 'run:a': 'PASSED', 'target:b': 'FAILED', 'attempt:c': 'ABANDONED' },
        { 'run:a': 'PASSED', 'target:b': 'PASSED', 'attempt:d': 'PASSED' },
      ),
      [
        { row: 'target:b', before: 'FAILED', after: 'PASSED' },
        { row: 'attempt:c', before: 'ABANDONED', after: 'gone' },
      ],
    );
    assert.deepEqual(changedTerminals({ 'run:a': 'PASSED' }, { 'run:a': 'PASSED' }), []);
  });
});

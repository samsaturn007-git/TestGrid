import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AttemptDeps, Completion } from '../src/attempt.ts';
import { Claim } from '../src/claim.ts';
import { pickExecutor, targetOf, unsupported } from '../src/executor.ts';
import { NoopExecutor } from '../src/noop-executor.ts';
import type { Executor } from '../src/executor.ts';
import { LocalPlaywrightExecutor } from '../src/local-executor.ts';

// PRD-09 FR-2: the executor seam. The local executor's behaviour is covered by attempt.test.ts and
// worker.test.ts, which still run through it unchanged.

const BASE = {
  attemptId: '00000000-0000-4000-8000-0000000000a1',
  attemptNo: 1,
  runId: '00000000-0000-4000-8000-0000000000b1',
  targetId: '00000000-0000-4000-8000-0000000000c1',
  leaseToken: 'A'.repeat(43),
  leaseTtlSeconds: 30,
  heartbeatIntervalSeconds: 10,
  suite: { suiteKey: 'checkout-smoke', revision: '0123456789ab' },
  engine: 'chromium',
  caseKeys: ['cart-total'],
  fixture: null,
  timeoutMs: 60000,
};

const PASSED: Completion = { status: 'COMPLETED_WITH_RESULTS', caseResults: [], workerError: null };

describe('Claim (PRD-09 fields)', () => {
  it('reads an older API that sends neither field as a LOCAL target', () => {
    const claim = Claim.parse(BASE);
    assert.equal(claim.executor, 'LOCAL');
    assert.equal(claim.profileKey, null);
  });

  it('accepts a cloud target and refuses a malformed profile key or an unknown field', () => {
    const cloud = Claim.parse({
      ...BASE,
      executor: 'BROWSERSTACK',
      profileKey: 'bs-win11-chrome-latest',
    });
    assert.deepEqual(targetOf(cloud), {
      executor: 'BROWSERSTACK',
      engine: 'chromium',
      profileKey: 'bs-win11-chrome-latest',
    });
    assert.throws(() => Claim.parse({ ...BASE, executor: 'SAUCE' }));
    assert.throws(() => Claim.parse({ ...BASE, profileKey: '--headed' }));
    assert.throws(() => Claim.parse({ ...BASE, capabilities: { os: 'Windows' } }));
  });
});

describe('pickExecutor', () => {
  const local = new LocalPlaywrightExecutor({} as AttemptDeps, () => Promise.resolve(PASSED));

  it('gives a local target to the local executor and nothing else', () => {
    assert.equal(
      pickExecutor([local], { executor: 'LOCAL', engine: 'webkit', profileKey: null }),
      local,
    );
    assert.equal(
      pickExecutor([local], {
        executor: 'BROWSERSTACK',
        engine: 'chromium',
        profileKey: 'bs-win11-chrome-latest',
      }),
      null,
    );
  });

  it('takes the first executor that supports the target', () => {
    const cloud: Executor = {
      id: 'BROWSERSTACK',
      supports: (t) => t.executor === 'BROWSERSTACK',
      execute: () => Promise.resolve(PASSED),
    };
    const target = {
      executor: 'BROWSERSTACK' as const,
      engine: 'chromium' as const,
      profileKey: 'bs-x',
    };
    assert.equal(pickExecutor([local, cloud], target), cloud);
  });

  it('a target no executor supports completes as INFRA_ERROR / CONFIG, never a pass', () => {
    const result = unsupported({
      executor: 'BROWSERSTACK',
      engine: 'webkit',
      profileKey: 'bs-mac-safari-latest',
    });
    assert.equal(result.status, 'INFRA_ERROR');
    assert.equal(result.workerError?.errorClass, 'CONFIG');
    assert.match(
      result.workerError?.message ?? '',
      /no executor for BROWSERSTACK profile bs-mac-safari-latest/,
    );
  });
});

describe('LocalPlaywrightExecutor', () => {
  it('passes the claim, its deps, the signal and the evidence hook through unchanged', async () => {
    const seen: unknown[] = [];
    const deps = { workerRoot: '/w' } as AttemptDeps;
    const exec = new LocalPlaywrightExecutor(deps, (claim, d, signal, onEvidence) => {
      seen.push(claim, d, signal, onEvidence);
      return Promise.resolve(PASSED);
    });
    const claim = Claim.parse(BASE);
    const signal = new AbortController().signal;
    const hook = () => Promise.resolve();
    assert.equal(await exec.execute({ claim, onEvidence: hook }, signal), PASSED);
    assert.deepEqual(seen, [claim, deps, signal, hook]);
  });
});

describe('PRD-12 FR-7: NoopExecutor', () => {
  it('reports every claimed case PASSED without running anything, for LOCAL targets only', async () => {
    const claim = Claim.parse(BASE);
    const noop = new NoopExecutor();
    assert.equal(noop.supports(targetOf(claim)), true);
    assert.equal(
      noop.supports({ executor: 'BROWSERSTACK', engine: 'chromium', profileKey: 'p' }),
      false,
    );
    const result = await noop.execute({ claim });
    assert.equal(result.status, 'COMPLETED_WITH_RESULTS');
    assert.equal(result.workerError, null);
    assert.deepEqual(
      result.caseResults.map((c) => [c.caseKey, c.status, c.durationMs]),
      claim.caseKeys.map((k) => [k, 'PASSED', 0]),
    );
  });
});

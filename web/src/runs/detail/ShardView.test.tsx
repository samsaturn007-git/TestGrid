import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RunResponse, RunResults, RunTarget } from '../../api/types.ts';
import { catalogApi, json, stubApi, type StubHandler } from '../../test/api.ts';
import { expectNoSeriousA11yViolations } from '../../test/axe.ts';
import { qualityFor } from '../../test/qualityFixtures.ts';
import { renderApp } from '../../test/render.tsx';
import {
  attempt,
  attemptResults,
  result,
  results,
  run,
  T1,
  target,
  timelineFor,
} from '../../test/runFixtures.ts';
import { shardGroups } from './model.ts';

// Component tests against a fake API (mocked, not live).

afterEach(() => {
  vi.unstubAllGlobals();
});

function shard(
  index: number,
  caseKeys: string[],
  predictedMs: number,
  overrides: Partial<RunTarget> = {},
): RunTarget {
  return target('chromium', 'PASSED', {
    id: `5a000000-0000-4000-8000-00000000000${index}`,
    targetKey: `local:chromium:${index}`,
    shardIndex: index,
    shardCount: 3,
    caseKeys,
    predictedMs,
    predictionSource: 'MANIFEST',
    ...overrides,
  });
}

const finishedAt = (ms: number) => new Date(Date.parse(T1) + ms).toISOString();

const sharded = run({
  status: 'PASSED',
  fixture: null,
  sharding: { mode: 'DURATION_BALANCED', shards: 3 },
  targets: [
    shard(0, ['add-to-cart', 'cart-total'], 40_000, {
      latestAttempt: attempt(1, 'PASSED', { finishedAt: finishedAt(41_000) }),
    }),
    shard(1, ['checkout-happy-path'], 39_000, {
      latestAttempt: attempt(1, 'PASSED', { finishedAt: finishedAt(40_500) }),
    }),
    shard(2, ['guest-checkout', 'promo-code'], 39_000, {
      status: 'RUNNING',
      finishedAt: null,
      latestAttempt: attempt(1, 'RUNNING'),
    }),
  ],
});
const shardedResults: RunResults = results(sharded, [
  [
    attemptResults(attempt(1, 'PASSED'), [
      result('add-to-cart', 'PASSED'),
      result('cart-total', 'PASSED'),
    ]),
  ],
  [attemptResults(attempt(1, 'PASSED'), [result('checkout-happy-path', 'PASSED')])],
  [],
]);

function runApi(r: RunResponse, res: RunResults): StubHandler {
  return ({ path }) => {
    if (path === `/runs/${r.id}`) return json(r);
    if (path === `/runs/${r.id}/results`) return json(res);
    if (path === `/runs/${r.id}/timeline`) return json(timelineFor(r, res));
    if (path === `/runs/${r.id}/quality`) return json(qualityFor(r));
    return undefined;
  };
}

describe('shard view (PRD-11 FR-8, T7)', () => {
  it('groups shards by engine with their cases, predictions and spreads', () => {
    const [group] = shardGroups(sharded);
    expect(group?.label).toBe('chromium');
    expect(group?.rows.map((r) => [r.target.shardIndex, r.caseCount, r.actualMs])).toEqual([
      [0, 2, 41_000],
      [1, 1, 40_500],
      [2, 2, null],
    ]);
    expect(group?.predictedSpreadMs).toBe(1_000);
    expect(group?.actualSpreadMs).toBeNull(); // shard 3 is still running
  });

  it('shows each shard with its cases, prediction source, running time and status', async () => {
    stubApi(runApi(sharded, shardedResults), catalogApi());
    renderApp(`/runs/${sharded.id}`);
    const section = await screen.findByRole('region', { name: 'Shards' });
    expect(section).toHaveTextContent('DURATION_BALANCED · 3');
    const table = within(section).getByRole('table', { name: /chromium/ });
    expect(table).toHaveAccessibleName(
      /predicted spread \(longest − shortest shard\): 1\.0 s · actual spread: when every shard has finished/,
    );
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((r) => r.textContent)).toEqual([
      expect.stringMatching(/^1\/32.*40\.0 smanifest41\.0 s.*PASSED/),
      expect.stringMatching(/^2\/31.*39\.0 smanifest40\.5 s.*PASSED/),
      expect.stringMatching(/^3\/32.*39\.0 smanifest–.*RUNNING/),
    ]);
  });

  it("labels each shard's matrix column and marks the cases a shard does not run", async () => {
    stubApi(runApi(sharded, shardedResults), catalogApi());
    renderApp(`/runs/${sharded.id}`);
    const matrix = await screen.findByRole('table', { name: /Case results by engine/ });
    const headers = within(matrix).getAllByRole('columnheader').slice(1);
    expect(headers.map((h) => h.textContent)).toEqual([
      expect.stringContaining('shard 1/3'),
      expect.stringContaining('shard 2/3'),
      expect.stringContaining('shard 3/3'),
    ]);
    expect(headers[0]).toHaveTextContent('predicted 40.0 s · manifest');
    const row = within(matrix).getByRole('row', { name: /^checkout-happy-path/ });
    const cells = within(row).getAllByRole('cell');
    expect(cells[0]).toHaveTextContent('checkout-happy-path is not in this shard');
    expect(within(cells[1] as HTMLElement).getByRole('button')).toHaveAccessibleName(
      /checkout-happy-path on chromium/,
    );
    expect(cells[2]).toHaveTextContent('is not in this shard');
  });

  it('is absent for an unsharded run', async () => {
    const plain = run();
    stubApi(runApi(plain, results(plain, [])), catalogApi());
    renderApp(`/runs/${plain.id}`);
    await screen.findByRole('table', { name: /Case results by engine/ });
    expect(screen.queryByRole('region', { name: 'Shards' })).toBeNull();
  });

  it('has no serious accessibility violations', async () => {
    stubApi(runApi(sharded, shardedResults), catalogApi());
    renderApp(`/runs/${sharded.id}`);
    await screen.findByRole('region', { name: 'Shards' });
    await expectNoSeriousA11yViolations();
  });
});

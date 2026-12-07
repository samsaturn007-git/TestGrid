import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChaosReport } from '../api/types.ts';
import { catalogApi, json, stubApi, type StubHandler } from '../test/api.ts';
import { expectNoSeriousA11yViolations } from '../test/axe.ts';
import { renderApp } from '../test/render.tsx';

// PRD-10 FR-6 against a fake API (mocked, not live).

const RUN = '7c1e04b9-0000-4000-8000-0000000c0a05';
const held = ['I1', 'I2', 'I3', 'I4', 'I5', 'I6', 'I7', 'I8', 'I9'].map((invariant) => ({
  invariant,
  title: invariant,
  ok: true,
  violations: 0,
}));

const report: ChaosReport = {
  id: '2026-12-07',
  command: 'make chaos DRILL=d02,d07 REPEAT=2',
  startedAt: '2026-12-07T12:00:00Z',
  finishedAt: '2026-12-07T12:10:00Z',
  environment: { CPU: 'Apple M4, 10 cores', RAM: '16 GiB' },
  drills: [
    {
      drill: 'd02-worker-kill-running',
      iterations: 2,
      passed: 2,
      violations: {},
      recoveryMedianMs: 77_000,
      recoveryMaxMs: 78_000,
      consistent: true,
      failures: [],
    },
    {
      drill: 'd07-zombie-worker',
      iterations: 2,
      passed: 1,
      violations: { I4: 1 },
      recoveryMedianMs: 77_300,
      recoveryMaxMs: 79_000,
      consistent: false,
      failures: [{ iteration: 2, cause: 'I4 one attempt carries…: {"attempt_id":"a1"}' }],
    },
  ],
  iterations: [
    {
      drill: 'd07-zombie-worker',
      iteration: 2,
      ok: false,
      seconds: 85,
      runs: [{ runId: RUN, recoveryMs: 79_000 }],
      error: null,
      checks: [{ name: 'the newer attempt is authoritative', ok: true, detail: 'TIMED_OUT' }],
      invariants: held.map((i) => (i.invariant === 'I4' ? { ...i, ok: false, violations: 1 } : i)),
    },
  ],
};

function chaosApi(): StubHandler {
  return ({ path }) => {
    if (path === '/chaos/reports') {
      return json({
        items: [
          {
            id: '2026-12-07',
            command: report.command,
            startedAt: report.startedAt,
            finishedAt: report.finishedAt,
            drills: 2,
            iterations: 4,
            passed: 3,
          },
        ],
      });
    }
    if (path === '/chaos/reports/2026-12-07') return json(report);
    return undefined;
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('chaos reports (PRD-10 FR-6)', () => {
  it('has no Chaos entry, and explains why, where chaos is off', async () => {
    const api = stubApi(chaosApi(), catalogApi({ chaos: false }));
    renderApp('/chaos');
    expect(await screen.findByText('Chaos reports are not available here')).toBeVisible();
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    expect(within(nav).queryByRole('link', { name: 'Chaos' })).toBeNull();
    expect(api.requests.some((r) => r.path.startsWith('/chaos'))).toBe(false);
  });

  it('lists the reports, newest first, from the nav entry', async () => {
    stubApi(chaosApi(), catalogApi({ chaos: true }));
    const { user } = renderApp('/');
    const nav = screen.getByRole('navigation', { name: 'Primary' });
    await user.click(await within(nav).findByRole('link', { name: 'Chaos' }));
    const table = await screen.findByRole('table', { name: /Chaos reports/ });
    const row = within(table).getAllByRole('row')[1] as HTMLElement;
    expect(row).toHaveTextContent('2026-12-07');
    expect(row).toHaveTextContent('3/4');
    await expectNoSeriousA11yViolations(document.body);
  });

  it('shows the scoreboard, the failure with its cause, the iterations with run links and the environment', async () => {
    stubApi(chaosApi(), catalogApi({ chaos: true }));
    const { user } = renderApp('/chaos/2026-12-07');
    const scoreboard = await screen.findByRole('table', { name: /Passes, invariants/ });
    const rows = within(scoreboard).getAllByRole('row').slice(1);
    expect(rows[0]).toHaveTextContent('2/2');
    expect(rows[0]).toHaveTextContent('all held');
    expect(rows[1]).toHaveTextContent('1/2');
    expect(rows[1]).toHaveTextContent('I4 failed ×1');
    expect(rows[1]).toHaveTextContent('no');
    expect(screen.getByText(/d07-zombie-worker #2/).closest('li')).toHaveTextContent(
      '{"attempt_id":"a1"}',
    );
    await user.click(screen.getByText('d07-zombie-worker', { selector: 'summary' }));
    expect(screen.getByRole('link', { name: /run 7c1e04b9/ })).toHaveAttribute(
      'href',
      `/runs/${RUN}`,
    );
    expect(screen.getByText(/I4 I4: 1 violating rows/)).toBeVisible();
    expect(screen.getByText('Apple M4, 10 cores')).toBeVisible();
    await expectNoSeriousA11yViolations(document.body);
  });
});

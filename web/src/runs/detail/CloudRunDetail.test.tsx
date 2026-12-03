import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExternalSession, RunExternalSessions } from '../../api/types.ts';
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
  target,
  timelineFor,
} from '../../test/runFixtures.ts';

// PRD-09 FR-6, FR-8 against a fake API (mocked, not live): a run with a cloud target.

const BUILD = 'b0'.repeat(20);
const SESSION = '5e551001' + '0'.repeat(32);

const cloudTarget = target('chromium', 'PASSED', {
  id: '00000000-0000-4000-8000-0000000c10d0',
  targetKey: 'browserstack:bs-win11-chrome-latest:0',
  executor: 'BROWSERSTACK',
  profileKey: 'bs-win11-chrome-latest',
});
const brokenTarget = target('webkit', 'INFRA_ERROR', {
  id: '00000000-0000-4000-8000-0000000c10d1',
  targetKey: 'browserstack:bs-mac-safari-latest:0',
  executor: 'BROWSERSTACK',
  profileKey: 'bs-mac-safari-latest',
});
const cloudRun = run({
  id: '7c1e04b9-0000-4000-8000-0000000c10d9',
  status: 'INFRA_ERROR',
  targets: [cloudTarget, brokenTarget],
});
const cloudResults = results(cloudRun, [
  [attemptResults(attempt(1, 'PASSED'), [result('cart-total', 'PASSED', 900)])],
  [
    attemptResults(
      attempt(1, 'INFRA_ERROR', { errorClass: 'CONFIG' }),
      [],
      'the daily BrowserStack session budget is spent (4 of 4 used today; BROWSERSTACK_MAX_SESSIONS_PER_DAY)',
    ),
  ],
]);

function session(overrides: Partial<ExternalSession> = {}): ExternalSession {
  return {
    id: 'e0000000-0000-4000-8000-000000000001',
    targetId: cloudTarget.id,
    targetKey: cloudTarget.targetKey,
    profileKey: 'bs-win11-chrome-latest',
    attemptId: 'a0000000-0000-4000-8000-000000000001',
    attemptNo: 1,
    provider: 'BROWSERSTACK',
    buildId: BUILD,
    sessionId: SESSION,
    remoteStatus: 'passed',
    status: 'PASSED',
    verified: true,
    dashboardUrl: `https://automate.browserstack.com/builds/${BUILD}/sessions/${SESSION}`,
    fetchedAt: '2026-11-22T11:52:00.000Z',
    ...overrides,
  };
}

function api(sessions: ExternalSession[]): StubHandler {
  const body: RunExternalSessions = { runId: cloudRun.id, sessions };
  return ({ path }) => {
    if (path === `/runs/${cloudRun.id}`) return json(cloudRun);
    if (path === `/runs/${cloudRun.id}/results`) return json(cloudResults);
    if (path === `/runs/${cloudRun.id}/timeline`) return json(timelineFor(cloudRun, cloudResults));
    if (path === `/runs/${cloudRun.id}/quality`) return json(qualityFor(cloudRun));
    if (path === `/runs/${cloudRun.id}/external-sessions`) return json(body);
    return undefined;
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a run with cloud targets (PRD-09 FR-8)', () => {
  it('labels cloud targets by profile with a Cloud tag, never as a local engine', async () => {
    stubApi(api([session()]), catalogApi());
    renderApp(`/runs/${cloudRun.id}`);
    const matrix = await screen.findByRole('table', { name: /Case results by engine/ });
    const headers = within(matrix).getAllByRole('columnheader');
    expect(headers[1]).toHaveTextContent('Cloud');
    expect(headers[1]).toHaveTextContent('bs-win11-chrome-latest');
    expect(headers[1]).not.toHaveTextContent('chromium');
    expect(screen.getByText('bs-win11-chrome-latest · bs-mac-safari-latest')).toBeVisible();
  });

  it('lists the sessions with BrowserStack’s word, TestGrid’s result and a verified link', async () => {
    stubApi(
      api([
        session(),
        session({
          id: 'e0000000-0000-4000-8000-000000000002',
          targetKey: brokenTarget.targetKey,
          profileKey: 'bs-mac-safari-latest',
          sessionId: '5e551002' + '0'.repeat(32),
          remoteStatus: 'done',
          status: 'INFRA_ERROR',
          verified: false,
          dashboardUrl: null,
        }),
      ]),
      catalogApi(),
    );
    renderApp(`/runs/${cloudRun.id}`);
    const section = await screen.findByRole('region', { name: /Cloud sessions/ });
    const table = await within(section).findByRole('table', { name: /BrowserStack sessions/ });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows).toHaveLength(2);
    const link = within(rows[0] as HTMLElement).getByRole('link', { name: /Open in BrowserStack/ });
    expect(link).toHaveAttribute('href', session().dashboardUrl);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    // BrowserStack said "done" but the attempt had no results: never PASSED, and no link.
    expect(rows[1]).toHaveTextContent('done');
    expect(rows[1]).toHaveTextContent('INFRA_ERROR');
    expect(rows[1]).toHaveTextContent('not verified');
    expect(within(rows[1] as HTMLElement).queryByRole('link')).toBeNull();
    await expectNoSeriousA11yViolations(section);
  });

  it('explains a cloud failure in the attempt it belongs to', async () => {
    stubApi(api([]), catalogApi());
    renderApp(`/runs/${cloudRun.id}`);
    const card = await screen.findByRole('article', {
      name: /browserstack:bs-mac-safari-latest:0/,
    });
    expect(await within(card).findByText(/Cloud session budget:/)).toBeVisible();
    expect(
      within(card).getByText(/wait for the daily budget to reset at midnight UTC/),
    ).toBeVisible();
  });

  it('asks for no cloud sessions on a local-only run', async () => {
    const localRun = run();
    const localResults = results(localRun, []);
    const stub = stubApi(({ path }) => {
      if (path === `/runs/${localRun.id}`) return json(localRun);
      if (path === `/runs/${localRun.id}/results`) return json(localResults);
      if (path === `/runs/${localRun.id}/timeline`)
        return json(timelineFor(localRun, localResults));
      if (path === `/runs/${localRun.id}/quality`) return json(qualityFor(localRun));
      return undefined;
    }, catalogApi());
    renderApp(`/runs/${localRun.id}`);
    await screen.findByRole('table', { name: /Case results by engine/ });
    expect(screen.queryByRole('region', { name: /Cloud sessions/ })).toBeNull();
    expect(stub.requests.some((r) => r.path.endsWith('/external-sessions'))).toBe(false);
  });
});

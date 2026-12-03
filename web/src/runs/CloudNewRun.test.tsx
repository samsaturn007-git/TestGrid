import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreateRunRequest, RunResponse } from '../api/types.ts';
import {
  CHECKOUT,
  CLOUD_PROFILES,
  catalogApi,
  json,
  problem,
  PROJECT_ID,
  stubApi,
  type StubHandler,
} from '../test/api.ts';
import { expectNoSeriousA11yViolations } from '../test/axe.ts';
import { renderApp } from '../test/render.tsx';

// PRD-09 FR-8, AC-1 against a fake API (mocked, not live): the cloud profile selector.

const RUNS_PATH = `/projects/${PROJECT_ID}/runs`;
const ON = { available: true, reason: null, profiles: CLOUD_PROFILES };
const OFF = {
  available: false,
  reason: 'BROWSERSTACK_USERNAME and BROWSERSTACK_ACCESS_KEY are not both set on the API.',
  profiles: CLOUD_PROFILES,
};

function accepted(request: CreateRunRequest): Response {
  return json(
    {
      id: '00000000-0000-4000-8000-00000000c10d',
      projectId: PROJECT_ID,
      suiteId: CHECKOUT.id,
      suiteKey: request.suiteKey,
      suiteRevision: CHECKOUT.revision,
      status: 'QUEUED',
      trigger: 'MANUAL',
      idempotencyKey: request.idempotencyKey,
      fixture: request.fixture ?? null,
      sharding: { mode: 'NONE', shards: 1 },
      source: null,
      queuedAt: '2026-12-04T00:00:00Z',
      startedAt: null,
      finishedAt: null,
      cancelRequestedAt: null,
      parentRunId: null,
      rerunIds: [],
      targets: [],
      links: { self: '/api/v1/runs/x', suite: null },
    } satisfies RunResponse,
    202,
  );
}

function post(answer: (request: CreateRunRequest) => Response): StubHandler {
  return ({ method, path, body }) =>
    method === 'POST' && path === RUNS_PATH ? answer(body as CreateRunRequest) : undefined;
}

async function openDialog() {
  const app = renderApp('/');
  await app.user.click(await screen.findByRole('button', { name: 'New run' }));
  const dialog = await screen.findByRole('dialog', { name: 'New run' });
  await within(dialog).findByLabelText('Suite');
  return { ...app, dialog };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('cloud profiles in the new-run dialog (PRD-09 FR-8)', () => {
  it('without credentials: lists the profiles disabled, with the reason as their description', async () => {
    stubApi(catalogApi({ cloud: OFF }));
    const { dialog } = await openDialog();
    const group = within(dialog).getByRole('group', { name: /Cloud profiles/ });
    expect(group).toBeDisabled();
    for (const box of within(group).getAllByRole('checkbox')) {
      expect(box).toBeDisabled();
      expect(box).not.toBeChecked();
    }
    expect(group).toHaveAccessibleDescription(OFF.reason);
    expect(within(group).getByText(OFF.reason)).toBeVisible();
    // Local engines are untouched.
    expect(within(dialog).getByRole('checkbox', { name: 'chromium' })).toBeEnabled();
    await expectNoSeriousA11yViolations(dialog);
  });

  it('has no cloud section when the manifest has no profiles', async () => {
    stubApi(catalogApi());
    const { dialog } = await openDialog();
    expect(within(dialog).queryByRole('group', { name: /Cloud profiles/ })).toBeNull();
  });

  it('with BrowserStack on: sends the chosen profile as a BROWSERSTACK target', async () => {
    const api = stubApi(catalogApi({ cloud: ON }), post(accepted));
    const { dialog, user } = await openDialog();
    const group = within(dialog).getByRole('group', { name: /Cloud profiles/ });
    expect(within(group).getAllByRole('checkbox', { checked: false })).toHaveLength(2);
    await user.click(within(dialog).getByRole('checkbox', { name: 'firefox' }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'webkit' }));
    await user.click(within(group).getByRole('checkbox', { name: /Windows 11 · Chrome/ }));
    expect(within(dialog).getByText(/^2 targets of 3/)).toBeVisible();
    await expectNoSeriousA11yViolations(dialog);
    await user.click(within(dialog).getByRole('button', { name: 'Start run' }));
    const sent = api.posts()[0]?.body as CreateRunRequest;
    expect(sent.targets).toEqual([
      { executor: 'LOCAL', engine: 'chromium' },
      { executor: 'BROWSERSTACK', profileKey: 'bs-win11-chrome-latest' },
    ]);
  });

  it('refuses more than 3 targets in all before sending anything', async () => {
    const api = stubApi(catalogApi({ cloud: ON }), post(accepted));
    const { dialog, user } = await openDialog();
    const group = within(dialog).getByRole('group', { name: /Cloud profiles/ });
    await user.click(within(group).getByRole('checkbox', { name: /Windows 11 · Chrome/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Start run' }));
    expect(await within(dialog).findByText(/at most 3 targets/)).toBeVisible();
    expect(api.posts()).toHaveLength(0);
  });

  it('explains a refused budget (422 executor-unavailable) with what to do', async () => {
    const detail =
      'this run asks for 2 BrowserStack sessions; the per-run budget is 1 (BROWSERSTACK_MAX_SESSIONS_PER_RUN)';
    stubApi(
      catalogApi({ cloud: ON }),
      post(() => problem(422, 'executor-unavailable', 'Executor unavailable', { detail })),
    );
    const { dialog, user } = await openDialog();
    const group = within(dialog).getByRole('group', { name: /Cloud profiles/ });
    await user.click(within(dialog).getByRole('checkbox', { name: 'firefox' }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'webkit' }));
    await user.click(within(dialog).getByRole('checkbox', { name: 'chromium' }));
    for (const box of within(group).getAllByRole('checkbox')) await user.click(box);
    await user.click(within(dialog).getByRole('button', { name: 'Start run' }));
    const alert = await within(dialog).findByRole('alert');
    expect(alert).toHaveTextContent(detail);
    expect(alert).toHaveTextContent('Cloud session budget:');
    expect(alert).toHaveTextContent(/Choose fewer cloud profiles/);
  });
});

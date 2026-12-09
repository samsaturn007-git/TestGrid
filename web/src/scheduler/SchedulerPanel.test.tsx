import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SchedulerView } from '../api/types.ts';
import { catalogApi, json, problem, SCHEDULER, stubApi, workersApi } from '../test/api.ts';
import { expectNoSeriousA11yViolations } from '../test/axe.ts';
import { renderApp } from '../test/render.tsx';
import { coveredMs } from './SchedulerPanel.tsx';

// Component tests against a fake API (mocked, not live).

afterEach(() => {
  vi.unstubAllGlobals();
});

const LPT: SchedulerView = { ...SCHEDULER, policy: 'LPT_AGING', agingWeight: 0.5, version: 4 };

describe('scheduler panel (PRD-11 FR-8, T7)', () => {
  it('shows the settings the API returns', async () => {
    stubApi(workersApi(), catalogApi({ scheduler: LPT }));
    renderApp('/workers');
    const panel = await screen.findByRole('region', { name: 'Scheduler' });
    const facts = await within(panel).findByText('Policy', { selector: 'dt' });
    const list = facts.closest('dl') as HTMLElement;
    expect(list).toHaveTextContent('LPT_AGING');
    expect(list).toHaveTextContent('Aging weight0.5');
    // A 60 s head start covers 0.5 × 60 s = 30 s of predicted duration.
    expect(list).toHaveTextContent('overtaken only by one predicted more than 30 s longer');
    expect(list).toHaveTextContent('Global cap3 sessions at once');
    expect(list).toHaveTextContent('3 attempts · 30 s lease');
    expect(list).toHaveTextContent('Version4');
    expect(within(panel).getByRole('link', { name: /benchmark/ })).toHaveAttribute(
      'href',
      '/benchmarks',
    );
  });

  it('sends exactly the policy, weight, cap and reason, and says when it applied', async () => {
    const api = stubApi(workersApi(), catalogApi(), ({ method, path, body }) =>
      method === 'PUT' && path === '/scheduler'
        ? json({ ...LPT, version: 1, ...(body as object), reason: undefined })
        : undefined,
    );
    const { user } = renderApp('/workers');
    const form = await screen.findByRole('form', { name: 'Change the scheduler' });
    const apply = within(form).getByRole('button', { name: 'Apply' });
    expect(apply).toBeDisabled(); // nothing changed yet

    await user.click(within(form).getByRole('radio', { name: /LPT_AGING/ }));
    // FIFO's weight is 0: LPT_AGING would leave the wait unbounded.
    expect(within(form).getByText(/needs an aging weight above 0/)).toBeVisible();
    expect(within(form).getByRole('spinbutton', { name: /Aging weight/ })).toHaveAttribute(
      'aria-invalid',
      'true',
    );
    const weight = within(form).getByRole('spinbutton', { name: /Aging weight/ });
    await user.clear(weight);
    await user.type(weight, '0.5');
    const cap = within(form).getByRole('spinbutton', { name: /Global cap/ });
    await user.clear(cap);
    await user.type(cap, '2');
    expect(apply).toBeDisabled(); // no reason yet
    await user.type(within(form).getByRole('textbox', { name: /Reason/ }), 'benchmark cell A');
    await user.click(apply);

    expect(await screen.findByRole('status')).toHaveTextContent(
      "Applied as version 1. The dispatcher's next tick uses it.",
    );
    expect(api.requests.filter((r) => r.method === 'PUT')).toEqual([
      {
        method: 'PUT',
        path: '/scheduler',
        body: {
          policy: 'LPT_AGING',
          agingWeight: 0.5,
          globalMaxSessions: 2,
          reason: 'benchmark cell A',
        },
      },
    ]);
  });

  it("shows the API's refusal outside the local profile", async () => {
    stubApi(workersApi(), catalogApi(), ({ method, path }) =>
      method === 'PUT' && path === '/scheduler'
        ? problem(403, 'forbidden', 'Forbidden', {
            detail: 'The scheduler can be changed only in the local profile.',
          })
        : undefined,
    );
    const { user } = renderApp('/workers');
    const form = await screen.findByRole('form', { name: 'Change the scheduler' });
    const cap = within(form).getByRole('spinbutton', { name: /Global cap/ });
    await user.clear(cap);
    await user.type(cap, '4');
    await user.type(within(form).getByRole('textbox', { name: /Reason/ }), 'more slots');
    await user.click(within(form).getByRole('button', { name: 'Apply' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent(
      'The scheduler can be changed only in the local profile.',
    );
  });

  it('shows an error in the panel, not the page, when the settings cannot be read', async () => {
    // catalogApi would answer /scheduler, so this handler goes first.
    stubApi(
      ({ path }) =>
        path === '/scheduler' ? problem(500, 'internal', 'Internal error') : undefined,
      workersApi(),
      catalogApi(),
    );
    renderApp('/workers');
    const panel = await screen.findByRole('region', { name: 'Scheduler' });
    expect(await within(panel).findByRole('alert', {}, { timeout: 4000 })).toHaveTextContent(
      'Internal error',
    );
    expect(screen.getByRole('region', { name: 'Capacity' })).toBeVisible();
  });

  it('computes how much predicted duration a head start covers', () => {
    expect(coveredMs(0.5, 60_000)).toBe(30_000);
    expect(coveredMs(2, 1_000)).toBe(2_000);
  });

  it('has no serious accessibility violations', async () => {
    stubApi(workersApi(), catalogApi({ scheduler: LPT }));
    renderApp('/workers');
    await screen.findByRole('form', { name: 'Change the scheduler' });
    await expectNoSeriousA11yViolations();
  });
});

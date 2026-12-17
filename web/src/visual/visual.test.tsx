import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { VisualComparison } from '../api/types.ts';
import { catalogApi, json, problem, stubApi, type StubHandler } from '../test/api.ts';
import { expectNoSeriousA11yViolations } from '../test/axe.ts';
import { renderApp } from '../test/render.tsx';

// PRD-14 FR-4 component tests against a fake API (mocked, not live): the review queue, the
// three panes with the slider overlay, and the permissioned, audited decision.

const ID = '00000000-0000-4000-8000-0000000000c1';
const RUN = '00000000-0000-4000-8000-0000000000d1';
const BASELINE = '00000000-0000-4000-8000-0000000000b1';
const NEXT = '00000000-0000-4000-8000-0000000000b2';

function comparison(overrides: Partial<VisualComparison> = {}): VisualComparison {
  return {
    id: ID,
    runId: RUN,
    targetId: '00000000-0000-4000-8000-0000000000e1',
    attemptId: '00000000-0000-4000-8000-0000000000f1',
    key: {
      suiteKey: 'visual-smoke',
      caseKey: 'visual-checkout',
      snapshotName: 'checkout',
      engine: 'chromium',
      viewport: '1280x720',
      fixtureMode: 'PASS',
    },
    browserVersion: '149.0.7795.2',
    outcome: 'DIFF',
    review: 'UNREVIEWED',
    stale: false,
    width: 1280,
    height: 720,
    diffPixels: 4800,
    totalPixels: 921600,
    diffRatio: 4800 / 921600,
    sizeMismatch: false,
    pixelThreshold: 0.2,
    maxDiffRatio: 0.001,
    baseline: {
      id: BASELINE,
      key: {
        suiteKey: 'visual-smoke',
        caseKey: 'visual-checkout',
        snapshotName: 'checkout',
        engine: 'chromium',
        viewport: '1280x720',
        fixtureMode: 'PASS',
      },
      baselineVersion: 1,
      active: true,
      width: 1280,
      height: 720,
      browserVersion: '149.0.7795.2',
      sha256: 'a'.repeat(64),
      byteSize: 52000,
      sourceComparisonId: '00000000-0000-4000-8000-0000000000c0',
      approvedBy: 'ui',
      reason: 'first baseline',
      createdAt: '2026-12-16T10:00:00Z',
    },
    activeBaselineId: BASELINE,
    images: { baseline: true, current: true, diff: true },
    reviewedBy: null,
    reviewedAt: null,
    reviewReason: null,
    approvedBaselineId: null,
    createdAt: '2026-12-16T11:00:00Z',
    audit: [],
    ...overrides,
  };
}

const png = () =>
  new Response(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), {
    status: 200,
    headers: { 'Content-Type': 'image/png' },
  });

function visualApi(
  body: VisualComparison = comparison(),
  post?: (verb: string, sent: unknown) => Response,
): StubHandler {
  return ({ method, path, body: sent }) => {
    if (method === 'GET' && path.startsWith('/visual/comparisons?')) {
      return json({ items: [body] });
    }
    if (method === 'GET' && path === `/visual/comparisons/${ID}`) return json(body);
    if (method === 'GET' && path.startsWith(`/visual/comparisons/${ID}/images/`)) return png();
    if (method === 'GET' && path === `/visual/baselines/${NEXT}`) {
      return json({
        baseline: { ...body.baseline, id: NEXT, baselineVersion: 2 },
        versions: [
          { ...body.baseline, id: NEXT, baselineVersion: 2, active: true, approvedBy: 'ui' },
          { ...body.baseline, active: false },
        ],
      });
    }
    const verb = new RegExp(`^/visual/comparisons/${ID}/(approve|reject)$`).exec(path)?.[1];
    if (method === 'POST' && verb && post) return post(verb, sent);
    return undefined;
  };
}

const createObjectURL = vi.fn<(blob: Blob) => string>(() => 'blob:test');

beforeEach(() => {
  createObjectURL.mockClear();
  URL.createObjectURL = createObjectURL;
  URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('visual review queue (PRD-14 FR-4)', () => {
  it('lists pending comparisons by default with outcome, pixels and a link', async () => {
    const api = stubApi(catalogApi(), visualApi());
    renderApp('/visual');
    const table = await screen.findByRole('table', { name: /Screenshot comparisons/ });
    const row = within(table).getAllByRole('row')[1]!;
    expect(row).toHaveTextContent('visual-checkout · checkout');
    expect(within(row).getByRole('img', { name: 'Visual outcome: DIFF' })).toBeVisible();
    expect(row).toHaveTextContent('4,800 of 921,600 px (0.52 %)');
    expect(row).toHaveTextContent('waiting for review');
    expect(within(row).getByRole('link', { name: 'visual-checkout · checkout' })).toHaveAttribute(
      'href',
      `/visual/${ID}`,
    );
    expect(api.requests.some((r) => r.path === '/visual/comparisons?review=UNREVIEWED')).toBe(true);
    await expectNoSeriousA11yViolations();
  });
});

describe('visual comparison page (PRD-14 FR-4, VIS-001)', () => {
  it('shows baseline, current and diff, and the thresholds used', async () => {
    stubApi(catalogApi(), visualApi());
    renderApp(`/visual/${ID}`);
    for (const name of ['Baseline', 'Current', 'Diff']) {
      expect(
        await screen.findByRole('img', {
          name: `${name}: checkout on chromium at 1280x720`,
        }),
      ).toBeVisible();
    }
    const summary = screen.getByRole('region', { name: 'Summary' });
    expect(summary).toHaveTextContent('pixel threshold 0.2 · max diff ratio 0.001');
    expect(summary).toHaveTextContent('baseline v1 from 149.0.7795.2');
    await expectNoSeriousA11yViolations();
  });

  it('moves the overlay with the keyboard-operable slider', async () => {
    stubApi(catalogApi(), visualApi());
    renderApp(`/visual/${ID}`);
    const slider = await screen.findByRole('slider', { name: /Current capture shown up to 50 %/ });
    fireEvent.change(slider, { target: { value: '80' } });
    expect(screen.getByRole('slider', { name: /up to 80 %/ })).toHaveValue('80');
    const over = await screen.findByRole('img', {
      name: 'Current capture over the baseline, shown up to 80 %',
    });
    expect(over).toHaveStyle({ clipPath: 'inset(0 20% 0 0)' });
  });

  it('approves with a reason and shows the new version, the old one kept', async () => {
    const approved = comparison({
      review: 'APPROVED',
      reviewedBy: 'ui',
      reviewedAt: '2026-12-16T11:05:00Z',
      reviewReason: 'new button colour is intended',
      approvedBaselineId: NEXT,
      audit: [
        {
          id: '00000000-0000-4000-8000-00000000a001',
          actor: 'ui',
          action: 'VISUAL_BASELINE_APPROVED',
          occurredAt: '2026-12-16T11:05:00Z',
          metadata: { toVersion: 2, reason: 'new button colour is intended' },
        },
      ],
    });
    const api = stubApi(
      catalogApi(),
      visualApi(comparison(), () => json(approved)),
    );
    const { user } = renderApp(`/visual/${ID}`);
    const form = await screen.findByRole('form', { name: 'Decide' });
    expect(form).toHaveTextContent('version 2 of the baseline; version 1 is kept');
    const approve = within(form).getByRole('button', { name: 'Approve as new baseline' });
    expect(approve).toBeDisabled();
    await user.type(within(form).getByLabelText(/Reason/), 'new button colour is intended');
    await user.click(approve);
    expect(await screen.findByRole('status')).toHaveTextContent('Approved by ui on');
    expect(api.posts()).toEqual([
      {
        method: 'POST',
        path: `/visual/comparisons/${ID}/approve`,
        body: { reason: 'new button colour is intended' },
      },
    ]);
    const versions = await screen.findByRole('list', { name: 'Baseline versions' });
    expect(
      within(versions)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([expect.stringContaining('v2 (active)'), expect.stringContaining('v1 (kept)')]);
    expect(screen.getByText(/VISUAL_BASELINE_APPROVED → v2/)).toBeVisible();
  });

  it('shows why a token without baseline:write is refused', async () => {
    stubApi(
      catalogApi(),
      visualApi(comparison(), () =>
        problem(403, 'forbidden', 'Forbidden', { detail: 'token ci lacks baseline:write.' }),
      ),
    );
    const { user } = renderApp(`/visual/${ID}`);
    const form = await screen.findByRole('form', { name: 'Decide' });
    await user.type(within(form).getByLabelText(/Reason/), 'looks fine');
    await user.click(within(form).getByRole('button', { name: 'Reject' }));
    expect(await within(form).findByRole('alert')).toHaveTextContent(
      'token ci lacks baseline:write. Approving and rejecting need a token with baseline:write.',
    );
  });

  it('a stale comparison can be rejected but not approved', async () => {
    stubApi(catalogApi(), visualApi(comparison({ stale: true })));
    const { user } = renderApp(`/visual/${ID}`);
    const form = await screen.findByRole('form', { name: 'Decide' });
    expect(within(form).getByRole('note')).toHaveTextContent('The baseline changed');
    await user.type(within(form).getByLabelText(/Reason/), 'superseded');
    expect(within(form).getByRole('button', { name: 'Approve as new baseline' })).toBeDisabled();
    expect(within(form).getByRole('button', { name: 'Reject' })).toBeEnabled();
  });

  it('a first capture has no baseline or diff pane to show', async () => {
    stubApi(
      catalogApi(),
      visualApi(
        comparison({
          outcome: 'NO_BASELINE',
          baseline: null,
          activeBaselineId: null,
          diffPixels: null,
          diffRatio: null,
          images: { baseline: false, current: true, diff: false },
        }),
      ),
    );
    renderApp(`/visual/${ID}`);
    expect(await screen.findByText('No baseline yet.')).toBeVisible();
    expect(screen.getByText('Nothing to compare with yet.')).toBeVisible();
    expect(await screen.findByRole('form', { name: 'Decide' })).toHaveTextContent(
      'Approving makes this capture version 1 of the baseline.',
    );
    await waitFor(() => expect(createObjectURL).toHaveBeenCalled());
  });
});

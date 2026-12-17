import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExplainerSettings, FailureExplanation } from '../api/types.ts';
import { catalogApi, json, problem, PROJECT_ID, stubApi, type StubHandler } from '../test/api.ts';
import { expectNoSeriousA11yViolations } from '../test/axe.ts';
import { renderApp } from '../test/render.tsx';
import { group, GROUP_ID, RUN_ID } from '../failures/fixtures.ts';

// PRD-15 FR-1 and FR-5 component tests against a fake API (mocked, not live).

afterEach(() => {
  vi.unstubAllGlobals();
});

const ATTEMPT = '00000000-0000-4000-8000-0000000000a1';
const LOG_ID = '00000000-0000-4000-8000-0000000000f3';

function settings(overrides: Partial<ExplainerSettings> = {}): ExplainerSettings {
  return {
    projectId: PROJECT_ID,
    enabled: true,
    available: true,
    provider: 'MOCK',
    model: 'mock-ex-v1',
    unavailableReason: null,
    maxEvidenceBytes: 8192,
    dailyRequestCap: 20,
    dailyCostCapUsd: 1,
    requestsToday: 2,
    estimatedCostTodayUsd: 0,
    version: 1,
    updatedBy: 'admin',
    updatedAt: '2026-12-17T09:00:00Z',
    ...overrides,
  };
}

const SOURCES: FailureExplanation['evidence']['sources'] = [
  {
    id: 'G1',
    kind: 'GROUP',
    runId: null,
    attemptId: null,
    artifactId: null,
    engine: null,
    suiteKey: null,
    caseKey: null,
    status: null,
    attemptNo: null,
    firstLine: null,
    lastLine: null,
    text: 'Error: expect(locator).toHaveText(expected) failed',
    facts: {
      errorClass: 'ASSERTION',
      occurrences: 3,
      attempts: 3,
      runs: 1,
      engines: 3,
      passedOnRetry: 0,
      statusesSeen: ['FAILED'],
      casesLabelledFlaky: [],
    },
  },
  {
    id: 'O1',
    kind: 'OCCURRENCE',
    runId: RUN_ID,
    attemptId: ATTEMPT,
    artifactId: null,
    engine: 'chromium',
    suiteKey: 'checkout-smoke',
    caseKey: 'cart-total',
    status: 'FAILED',
    attemptNo: 1,
    firstLine: null,
    lastLine: null,
    text: 'Received: "$82.99"',
    facts: null,
  },
  {
    id: 'L1',
    kind: 'LOG',
    runId: RUN_ID,
    attemptId: ATTEMPT,
    artifactId: LOG_ID,
    engine: 'chromium',
    suiteKey: null,
    caseKey: null,
    status: null,
    attemptNo: null,
    firstLine: 12,
    lastLine: 40,
    text: '  ✘ cart-total\n  1 failed',
    facts: null,
  },
];

function explanation(overrides: Partial<FailureExplanation> = {}): FailureExplanation {
  return {
    id: 'e0000000-0000-4000-8000-000000000001',
    failureGroupId: GROUP_ID,
    notice: 'AI-generated suggestion — verify with evidence',
    provider: 'MOCK',
    model: 'mock-ex-v1',
    promptVersion: 'ex_v1',
    outcome: 'ACCEPTED',
    outcomeReason: null,
    summary: 'The cart total differs from the expected value in three attempts.',
    suspectedCategory: 'ENVIRONMENT',
    confidence: 0.6,
    uncertainty: 'Only one engine was read.',
    citations: [SOURCES[1]!, SOURCES[2]!],
    evidence: { bytes: 1840, sha256: 'b'.repeat(64), sources: SOURCES },
    usage: { inputTokens: null, outputTokens: null, estimatedCostUsd: 0, latencyMs: 3 },
    feedback: { helpful: 0, unhelpful: 0, mine: null },
    requestedBy: 'ui',
    createdAt: '2026-12-17T10:00:00Z',
    ...overrides,
  };
}

function explainerApi(
  s: ExplainerSettings | Response,
  items: FailureExplanation[] = [],
  extra?: StubHandler,
): StubHandler {
  return (request) => {
    const { method, path } = request;
    if (path === `/failure-groups/${GROUP_ID}` && method === 'GET') {
      // The PRD-07 fixture plus a log on the first occurrence, which L1 cites.
      const g = group();
      const first = g.occurrences[0]!;
      first.artifacts = [
        ...first.artifacts,
        { ...first.artifacts[0]!, id: LOG_ID, kind: 'LOG', caseKey: null, mime: 'text/plain' },
      ];
      return json(g);
    }
    if (path === `/projects/${PROJECT_ID}/explainer` && method === 'GET') {
      return s instanceof Response ? s : json(s);
    }
    if (path === `/failure-groups/${GROUP_ID}/explanations` && method === 'GET') {
      return json({ items });
    }
    return extra?.(request);
  };
}

describe('explain panel (PRD-15 FR-5)', () => {
  it('says the explainer is off and links to its settings, with no explain button', async () => {
    stubApi(catalogApi(), explainerApi(settings({ enabled: false })));
    renderApp(`/failures/${GROUP_ID}`);
    const panel = await screen.findByRole('region', { name: 'AI suggestion · optional' });
    expect(await within(panel).findByText(/off for this project/)).toBeVisible();
    expect(within(panel).getByRole('link', { name: 'explainer settings' })).toHaveAttribute(
      'href',
      `/projects/${PROJECT_ID}/explainer`,
    );
    expect(within(panel).queryByRole('button', { name: 'Explain (AI suggestion)' })).toBeNull();
  });

  it('shows why it is unavailable without a provider', async () => {
    stubApi(
      catalogApi(),
      explainerApi(
        settings({
          available: false,
          provider: null,
          model: null,
          unavailableReason:
            'the anthropic provider is configured but ANTHROPIC_API_KEY is not set',
        }),
      ),
    );
    renderApp(`/failures/${GROUP_ID}`);
    expect(await screen.findByText(/ANTHROPIC_API_KEY is not set/)).toBeVisible();
  });

  it('asks, then shows the labelled suggestion with its cited evidence and the unchanged label', async () => {
    const items: FailureExplanation[] = [];
    const api = stubApi(
      catalogApi(),
      explainerApi(settings(), items, ({ method, path }) => {
        if (method === 'POST' && path === `/failure-groups/${GROUP_ID}/explanations`) {
          items.unshift(explanation());
          return json(explanation(), 201);
        }
        return undefined;
      }),
    );
    const { user } = renderApp(`/failures/${GROUP_ID}`);
    await user.click(await screen.findByRole('button', { name: 'Explain (AI suggestion)' }));
    expect(api.posts().map((r) => r.path)).toEqual([`/failure-groups/${GROUP_ID}/explanations`]);

    const card = await screen.findByRole('article', { name: /AI suggestion from/ });
    expect(within(card).getByRole('note')).toHaveTextContent(
      'AI-generated suggestion — verify with evidence',
    );
    expect(card).toHaveTextContent('The cart total differs from the expected value');
    expect(within(card).getByRole('img', { name: 'Failure category: ENVIRONMENT' })).toBeVisible();
    expect(card).toHaveTextContent('the group’s category is still PRODUCT_SUSPECTED, from rule R5');
    expect(card).toHaveTextContent('Uncertainty: Only one engine was read.');
    const cited = within(card).getByRole('region', { name: 'Cited evidence' });
    expect(within(cited).getAllByRole('link', { name: `run ${RUN_ID.slice(0, 8)}` })).toHaveLength(
      2,
    );
    expect(cited).toHaveTextContent('cart-total · chromium · FAILED');
    expect(cited).toHaveTextContent('L1 log lines 12–40');
    expect(within(cited).getByRole('button', { name: 'download screenshot' })).toBeVisible();
    expect(within(cited).getAllByRole('button', { name: 'download log' })).toHaveLength(2);
    // The page's own summary still shows the rule's label.
    const summary = screen.getByRole('region', { name: 'Summary' });
    expect(within(summary).getByRole('img', { name: /PRODUCT_SUSPECTED/ })).toBeVisible();
  });

  it('shows a discarded answer’s reason and none of its text', async () => {
    stubApi(
      catalogApi(),
      explainerApi(settings(), [
        explanation({
          outcome: 'DISCARDED',
          outcomeReason: 'citation S99 is not a source in the evidence',
          summary: null,
          suspectedCategory: null,
          confidence: null,
          uncertainty: null,
          citations: [],
        }),
      ]),
    );
    renderApp(`/failures/${GROUP_ID}`);
    const card = await screen.findByRole('article', { name: /AI suggestion from/ });
    expect(card).toHaveTextContent(
      'The response was discarded: citation S99 is not a source in the evidence. None of its text is shown or kept.',
    );
    expect(within(card).queryByRole('group', { name: 'Was this useful?' })).toBeNull();
  });

  it('stores a thumbs up or down', async () => {
    const api = stubApi(
      catalogApi(),
      explainerApi(settings(), [explanation()], ({ method, path }) =>
        method === 'PUT' && path === `/explanations/${explanation().id}/feedback`
          ? json(explanation({ feedback: { helpful: 1, unhelpful: 0, mine: true } }))
          : undefined,
      ),
    );
    const { user } = renderApp(`/failures/${GROUP_ID}`);
    const useful = await screen.findByRole('group', { name: 'Was this useful?' });
    await user.click(within(useful).getByRole('button', { name: /^Not helpful/ }));
    const put = api.requests.find((r) => r.method === 'PUT');
    expect(put?.body).toEqual({ helpful: false });
  });

  it('shows the cap Problem when the daily limit is reached', async () => {
    stubApi(
      catalogApi(),
      explainerApi(settings(), [], ({ method }) =>
        method === 'POST'
          ? problem(429, 'rate-limited', 'Too many requests', {
              detail: "the explainer's daily cap for this project is reached (20 of 20 requests)",
            })
          : undefined,
      ),
    );
    const { user } = renderApp(`/failures/${GROUP_ID}`);
    await user.click(await screen.findByRole('button', { name: 'Explain (AI suggestion)' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('20 of 20 requests');
  });

  it('has no serious accessibility violations', async () => {
    stubApi(catalogApi(), explainerApi(settings(), [explanation()]));
    renderApp(`/failures/${GROUP_ID}`);
    await screen.findByRole('article', { name: /AI suggestion from/ });
    await expectNoSeriousA11yViolations();
  });
});

describe('explainer settings page (PRD-15 FR-1)', () => {
  it('says what is sent and never sent, and shows the caps', async () => {
    stubApi(catalogApi(), explainerApi(settings({ enabled: false })));
    renderApp(`/projects/${PROJECT_ID}/explainer`);
    const sent = await screen.findByRole('region', { name: 'What is sent, and where' });
    expect(sent).toHaveTextContent('Screenshots, traces or any other artifact bytes.');
    expect(sent).toHaveTextContent('at most 8192 bytes');
    expect(sent).toHaveTextContent('Nothing leaves it.');
    expect(sent).toHaveTextContent(
      'never changes a test status, a failure category or a quality gate',
    );
    expect(screen.getByRole('region', { name: 'Status' })).toHaveTextContent(
      'Today (UTC): 2 of 20 requests',
    );
  });

  it('sends the change with its reason and shows a 403 for a token without admin', async () => {
    const api = stubApi(
      catalogApi(),
      explainerApi(settings({ enabled: false }), [], ({ method }) =>
        method === 'PUT'
          ? problem(403, 'forbidden', 'Forbidden', { detail: 'this token lacks the admin scope' })
          : undefined,
      ),
    );
    const { user } = renderApp(`/projects/${PROJECT_ID}/explainer`);
    await user.type(await screen.findByLabelText(/Reason/), 'trial for triage');
    await user.click(screen.getByRole('button', { name: 'Enable explainer' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Only a token with the admin scope can change this. this token lacks the admin scope',
    );
    expect(api.requests.find((r) => r.method === 'PUT')?.body).toEqual({
      enabled: true,
      reason: 'trial for triage',
    });
  });

  it('has no serious accessibility violations', async () => {
    stubApi(catalogApi(), explainerApi(settings()));
    renderApp(`/projects/${PROJECT_ID}/explainer`);
    await screen.findByRole('region', { name: 'What is sent, and where' });
    await expectNoSeriousA11yViolations();
  });
});

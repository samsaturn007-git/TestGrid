import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalogApi, stubApi } from '../test/api.ts';
import { expectNoSeriousA11yViolations } from '../test/axe.ts';
import { renderApp } from '../test/render.tsx';

// Component tests (mocked API; the page itself reads the committed CSV, not the API).

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('benchmarks page (PRD-11 FR-8, T7)', () => {
  it('shows each ordering cell with its median, IQR and paired difference, and switches metric', async () => {
    const api = stubApi(catalogApi());
    const { user } = renderApp('/benchmarks');

    expect(await screen.findByRole('heading', { name: 'Benchmarks', level: 1 })).toBeVisible();
    expect(screen.getByText(/130 executions, 0 failed targets/)).toBeVisible();

    const uniform = screen.getByRole('table', { name: /^uniform/ });
    const lpt = within(uniform)
      .getAllByRole('row')
      .find((r) => r.textContent?.includes('LPT_AGING') && r.textContent.includes('79.7'));
    expect(lpt).toHaveTextContent('79.0–79.9');
    expect(lpt).toHaveTextContent('−5.2 s (−6.1 %) vs FIFO, 5/5 shorter');

    // Cap 1: ordering can't shorten the batch.
    const cap1 = within(uniform)
      .getAllByRole('row')
      .find((r) => r.textContent?.includes('LPT_AGING') && r.textContent.includes('152.4'));
    expect(cap1).toHaveTextContent('neutral or worse');

    await user.click(screen.getByRole('radio', { name: 'Median queue wait' }));
    const heavy = screen.getByRole('table', { name: /^heavy-tailed.*median queue wait/ });
    expect(heavy).toHaveTextContent('+21.6 s (+228.3 %) vs FIFO, 0/5 shorter');
    expect(heavy).toHaveTextContent('longer in every trial');

    // Nothing on this page calls the API beyond the shell's own requests.
    expect(api.requests.map((r) => r.path)).not.toContain('/scheduler');
  });

  it('shows the sharding cells against no sharding and against Playwright, labelled synthetic or observed', async () => {
    stubApi(catalogApi());
    renderApp('/benchmarks');
    const synthetic = await screen.findByRole('table', { name: /^synthetic-duration · synthetic/ });
    expect(synthetic).toHaveTextContent('−79.0 s (−65.8 %) vs NONE, 5/5 shorter');
    expect(synthetic).toHaveTextContent('−29.0 s (−41.5 %) vs PLAYWRIGHT_NATIVE-3, 5/5 shorter');
    const observed = screen.getByRole('table', { name: /^catalog-regression · observed/ });
    expect(observed).toHaveTextContent('vs PLAYWRIGHT_NATIVE-3, 3/5 shorter');
    expect(observed).toHaveTextContent('−0.1 s (−3.7 %)');
  });

  it('has no serious accessibility violations', async () => {
    stubApi(catalogApi());
    renderApp('/benchmarks');
    await screen.findByRole('table', { name: /^uniform/ });
    await expectNoSeriousA11yViolations();
  });
});

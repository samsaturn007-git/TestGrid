import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiDelete, apiGet, apiPost, apiPut } from '../api/client.ts';
import { NewRunProvider } from '../runs/NewRunProvider.tsx';
import { NewRunButton } from '../runs/NewRunButton.tsx';
import { DemoBanner } from './DemoBanner.tsx';
import { isDemo } from './mode.ts';
import { answer, type DemoSnapshot } from './recorded.ts';

// PRD-12 FR-8 / AC-5: the static demo answers from its recording and has no way to run anything.
const SNAPSHOT: DemoSnapshot = {
  capturedAt: '2026-12-10T00:00:00Z',
  source: 'test',
  responses: { '/projects': { items: [{ id: 'p1', name: 'Demo' }] } },
};

vi.mock('./snapshot.ts', () => ({
  demoAnswer: (method: string, path: string) => answer(SNAPSHOT, method, path),
}));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('recorded answers', () => {
  it('serves exactly what was recorded, says what was not, and refuses every write', () => {
    expect(answer(SNAPSHOT, 'GET', '/projects')).toEqual({
      status: 200,
      body: SNAPSHOT.responses['/projects'],
    });
    expect(answer(SNAPSHOT, 'GET', '/projects?filter=x').status).toBe(404);
    expect(answer(SNAPSHOT, 'GET', '/runs').status).toBe(404);
    for (const method of ['POST', 'PUT', 'DELETE']) {
      const refused = answer(SNAPSHOT, method, '/projects');
      expect(refused.status).toBe(405);
      expect(JSON.stringify(refused.body)).toContain('Read-only demo');
    }
  });
});

describe('the API client in the demo build', () => {
  it('never calls fetch: reads come from the recording, writes fail with 405', async () => {
    vi.stubEnv('VITE_TESTGRID_DEMO', '1');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    expect(isDemo()).toBe(true);

    await expect(apiGet('/projects')).resolves.toEqual(SNAPSHOT.responses['/projects']);
    for (const write of [
      () => apiPost('/projects/p1/runs', { suiteKey: 'checkout-smoke' }),
      () => apiPut('/scheduler', {}),
      () => apiDelete('/quarantines/q1'),
    ]) {
      const error: unknown = await write().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(405);
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('outside the demo build the client still uses fetch', async () => {
    const fetchSpy = vi.fn(() => Promise.resolve(new Response('{"items":[]}', { status: 200 })));
    vi.stubGlobal('fetch', fetchSpy);
    expect(isDemo()).toBe(false);
    await apiGet('/projects');
    expect(fetchSpy).toHaveBeenCalledOnce();
  });
});

describe('demo chrome', () => {
  it('hides the New run button and shows the recorded-sample banner', () => {
    vi.stubEnv('VITE_TESTGRID_DEMO', '1');
    render(
      <NewRunProvider>
        <NewRunButton />
        <DemoBanner />
      </NewRunProvider>,
    );
    expect(screen.queryByRole('button', { name: /new run/i })).not.toBeInTheDocument();
    const banner = screen.getByRole('note', { name: 'Recorded sample' });
    expect(banner).toHaveTextContent('Recorded sample.');
    expect(banner).toHaveTextContent('nothing can be run');
  });

  it('shows the New run button in the normal dashboard', () => {
    render(
      <NewRunProvider>
        <NewRunButton />
      </NewRunProvider>,
    );
    expect(screen.getByRole('button', { name: /new run/i })).toBeInTheDocument();
  });
});

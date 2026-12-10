import type { Problem } from '../api/types.ts';

// PRD-12 FR-8: the demo answers GET requests from a snapshot recorded from a real local stack
// (scripts/record-demo-data.mjs → demo-data/*.json). Nothing here can reach a network: there is
// no backend and no execution endpoint, and every write is refused in the browser.

export interface DemoSnapshot {
  capturedAt: string;
  source: string;
  /** GET path below /api/v1 (with its query string) → the JSON body the API answered. */
  responses: Record<string, unknown>;
}

export interface DemoAnswer {
  status: number;
  body: unknown;
}

function problem(status: number, title: string, detail: string): Problem {
  return { type: 'about:blank', title, status, detail } as Problem;
}

/** The recorded answer to one request, or a problem: never a network call. */
export function answer(snapshot: DemoSnapshot, method: string, path: string): DemoAnswer {
  if (method !== 'GET') {
    return {
      status: 405,
      body: problem(
        405,
        'Read-only demo',
        'This is a recorded sample with no backend: nothing can be created, changed or run.',
      ),
    };
  }
  // Keyed like the recorder keys them (URL pathname + search, so a bare `?` is dropped). Exact
  // matches only: a filter or page that wasn't recorded says so rather than showing other data.
  const url = new URL(path, 'http://demo.invalid');
  const key = url.pathname + url.search;
  if (key in snapshot.responses) return { status: 200, body: snapshot.responses[key] };
  const bare = url.pathname;
  return {
    status: 404,
    body: problem(404, 'Not in the recorded sample', `${bare} was not captured for this demo.`),
  };
}

import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

// PRD-09 FR-7: a small HTTP stand-in for BrowserStack Automate's REST API, serving the documented
// paths (docs/integrations/browserstack.md §4) with the shapes in ./fixtures. Each scenario is one
// way the real service can behave; contract tests point the client at it. Never a real network.

export type Scenario =
  /** Every documented call answers 200 with the fixtures. */
  | 'success'
  /** 401 with the documented body: wrong username or access key. */
  | 'unauthorized'
  /** 403: credentials valid, access refused (not documented; minimal body). */
  | 'forbidden'
  /** The first `failures` calls answer 429 with `Retry-After: 1`, then success. */
  | 'rate-limited'
  /** Like rate-limited, but without `Retry-After` (its presence is not documented). */
  | 'rate-limited-no-header'
  /** The first `failures` calls answer 503, then success. */
  | 'server-error'
  /** Accepts the request and never answers. */
  | 'timeout'
  /** The build lists 3 sessions; the session list has 2, one still starting with nulls. */
  | 'partial';

export interface MockOptions {
  scenario: Scenario;
  username: string;
  accessKey: string;
  /** How many calls fail before success, for the rate-limited and server-error scenarios. */
  failures?: number;
}

export interface RecordedRequest {
  method: string;
  path: string;
  authorized: boolean;
  body: unknown;
}

export interface RunningMock {
  url: string;
  requests: RecordedRequest[];
  close: () => Promise<void>;
}

const FIXTURES = path.join(import.meta.dirname, 'fixtures');

export function fixture(name: string): unknown {
  return JSON.parse(readFileSync(path.join(FIXTURES, `${name}.json`), 'utf8')) as unknown;
}

const BUILD_ID = /^[0-9a-f]{40}$/;
const ROUTES: { method: string; pattern: RegExp; fixture: (m: RegExpMatchArray) => unknown }[] = [
  { method: 'GET', pattern: /^\/automate\/plan\.json$/, fixture: () => fixture('plan') },
  { method: 'GET', pattern: /^\/automate\/builds\.json$/, fixture: () => fixture('builds') },
  {
    method: 'GET',
    pattern: /^\/automate\/builds\/([^/]+)\/sessions\.json$/,
    fixture: () => fixture('build-sessions'),
  },
  {
    method: 'GET',
    pattern: /^\/automate\/builds\/([^/]+)\.json$/,
    fixture: () => fixture('build'),
  },
  {
    method: 'GET',
    pattern: /^\/automate\/sessions\/([^/]+)\.json$/,
    fixture: () => fixture('session'),
  },
  {
    method: 'PUT',
    pattern: /^\/automate\/sessions\/([^/]+)\.json$/,
    fixture: () => fixture('session-marked'),
  },
];

function send(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve) => {
    let text = '';
    req.on('data', (c: Buffer) => (text += c.toString()));
    req.on('end', () => {
      try {
        resolve(text ? (JSON.parse(text) as unknown) : null);
      } catch {
        resolve(text);
      }
    });
  });
}

export async function startBrowserStackMock(options: MockOptions): Promise<RunningMock> {
  const requests: RecordedRequest[] = [];
  const expected =
    'Basic ' + Buffer.from(`${options.username}:${options.accessKey}`).toString('base64');
  let failed = 0;
  const failures = options.failures ?? 2;

  const server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', 'http://mock');
      const body = await readBody(req);
      const authorized = req.headers.authorization === expected;
      requests.push({
        method: req.method ?? 'GET',
        path: url.pathname + url.search,
        authorized,
        body,
      });

      if (options.scenario === 'timeout') return; // never answers
      if (!authorized || options.scenario === 'unauthorized') {
        return send(res, 401, (fixture('errors') as { unauthorized: unknown }).unauthorized);
      }
      if (options.scenario === 'forbidden') return send(res, 403, { message: 'Forbidden' });
      if (
        (options.scenario === 'rate-limited' || options.scenario === 'rate-limited-no-header') &&
        failed < failures
      ) {
        failed++;
        return send(
          res,
          429,
          { message: 'Too Many Requests' },
          options.scenario === 'rate-limited' ? { 'Retry-After': '1' } : {},
        );
      }
      if (options.scenario === 'server-error' && failed < failures) {
        failed++;
        return send(res, 503, { message: 'Service Unavailable' });
      }

      for (const route of ROUTES) {
        const match = url.pathname.match(route.pattern);
        if (!match || route.method !== req.method) continue;
        const id = match[1];
        if (id !== undefined && !BUILD_ID.test(id)) {
          return send(res, 404, (fixture('errors') as { buildNotFound: unknown }).buildNotFound);
        }
        let payload = route.fixture(match);
        if (options.scenario === 'partial' && route.pattern.source.includes('sessions\\.json')) {
          payload = fixture('build-sessions-partial');
        }
        // Paging as documented: limit (default 10, at most 100) and offset.
        if (Array.isArray(payload)) {
          const limit = Math.min(Number(url.searchParams.get('limit') ?? 10) || 10, 100);
          const offset = Number(url.searchParams.get('offset') ?? 0) || 0;
          payload = payload.slice(offset, offset + limit);
        }
        return send(res, 200, payload);
      }
      return send(res, 404, { message: 'Not Found' });
    })();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

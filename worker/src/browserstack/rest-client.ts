import { z } from 'zod';

// PRD-09 FR-5 / FR-7: BrowserStack Automate's REST API as the worker uses it (mark a session, read a
// build's sessions). Paths, shapes and limits are the documented ones
// (docs/integrations/browserstack.md §4); nothing here is guessed from memory.
//
// Safety rules: credentials go only into the Authorization header, never a URL, an error message
// or a log line; identifiers are checked before they enter a path; `public_url` (it carries an
// auth token) is dropped while parsing and never reaches the caller.

export const DEFAULT_BASE_URL = 'https://api.browserstack.com';

/** BrowserStack publishes 1600 requests per 5 minutes per user (5.3/s); stay well under it. */
export const DEFAULT_RATE = { capacity: 5, refillPerSecond: 4 } as const;
export const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 4;
/** A Retry-After longer than this is not waited out: the call fails as rate-limited instead. */
const MAX_RETRY_AFTER_MS = 60_000;
const PAGE = 100;
const MAX_SESSIONS = 1000;
const MAX_REASON = 250;
const HEX40 = /^[0-9a-f]{40}$/;

export type ErrorKind =
  'auth' | 'forbidden' | 'not-found' | 'rate-limited' | 'timeout' | 'unavailable' | 'bad-response';

/**
 * A failed call, classified for the worker's error classes: credentials that are wrong or not
 * allowed are CONFIG (FR-5), anything the network or BrowserStack might recover from is NETWORK.
 */
export class BrowserStackError extends Error {
  override name = 'BrowserStackError';
  readonly kind: ErrorKind;
  readonly status: number | null;

  constructor(kind: ErrorKind, message: string, status: number | null = null) {
    super(message);
    this.kind = kind;
    this.status = status;
  }

  get errorClass(): 'CONFIG' | 'NETWORK' | 'UNKNOWN' {
    if (this.kind === 'auth' || this.kind === 'forbidden') return 'CONFIG';
    if (this.kind === 'not-found' || this.kind === 'bad-response') return 'UNKNOWN';
    return 'NETWORK';
  }
}

const RawSession = z.object({
  hashed_id: z.string().regex(HEX40),
  name: z.string().nullish(),
  status: z.string().min(1).max(40),
  reason: z.string().nullish(),
  browser: z.string().nullish(),
  browser_version: z.string().nullish(),
  os: z.string().nullish(),
  os_version: z.string().nullish(),
  duration: z.number().nullish(),
  build_hashed_id: z.string().regex(HEX40).nullish(),
  browser_url: z.string().nullish(),
});
const Wrapped = z.object({ automation_session: RawSession });
const Plan = z.object({
  automate_plan: z.string(),
  parallel_sessions_running: z.number().int(),
  parallel_sessions_max_allowed: z.number().int(),
  queued_sessions: z.number().int(),
  queued_sessions_max_allowed: z.number().int(),
});

export interface ExternalSession {
  sessionId: string;
  buildId: string | null;
  /** BrowserStack's status, as sent; mapping it to a TestGrid status is T5's documented table. */
  status: string;
  reason: string | null;
  browser: string | null;
  browserVersion: string | null;
  os: string | null;
  osVersion: string | null;
  durationSeconds: number | null;
  /** The session's dashboard page, only when it is on automate.browserstack.com. */
  dashboardUrl: string | null;
}

export type Plan = z.infer<typeof Plan>;

function toSession(raw: z.infer<typeof RawSession>): ExternalSession {
  const url = raw.browser_url ?? null;
  return {
    sessionId: raw.hashed_id,
    buildId: raw.build_hashed_id ?? null,
    status: raw.status,
    reason: raw.reason ?? null,
    browser: raw.browser ?? null,
    browserVersion: raw.browser_version ?? null,
    os: raw.os ?? null,
    osVersion: raw.os_version ?? null,
    durationSeconds: raw.duration ?? null,
    dashboardUrl: url?.startsWith('https://automate.browserstack.com/') ? url : null,
  };
}

export interface ClientDeps {
  fetch?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

/** A token bucket: at most `capacity` calls at once, refilled at `refillPerSecond`. */
export class TokenBucket {
  #tokens: number;
  #last: number;
  readonly #capacity: number;
  readonly #rate: number;
  readonly #now: () => number;
  readonly #sleep: (ms: number) => Promise<void>;

  constructor(
    capacity: number,
    refillPerSecond: number,
    now: () => number,
    sleep: (ms: number) => Promise<void>,
  ) {
    this.#capacity = capacity;
    this.#rate = refillPerSecond;
    this.#tokens = capacity;
    this.#now = now;
    this.#sleep = sleep;
    this.#last = now();
  }

  async take(): Promise<void> {
    for (;;) {
      const now = this.#now();
      this.#tokens = Math.min(
        this.#capacity,
        this.#tokens + ((now - this.#last) / 1000) * this.#rate,
      );
      this.#last = now;
      if (this.#tokens >= 1) {
        this.#tokens -= 1;
        return;
      }
      await this.#sleep(Math.ceil(((1 - this.#tokens) / this.#rate) * 1000));
    }
  }
}

/** Retry-After as delta seconds or an HTTP date; null when absent or unreadable. */
export function retryAfterMs(header: string | null, now: number): number | null {
  if (header === null) return null;
  const value = header.trim();
  if (/^[0-9]{1,6}$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? null : Math.max(0, date - now);
}

export class BrowserStackRestClient {
  readonly #base: string;
  readonly #auth: string;
  readonly #timeoutMs: number;
  readonly #fetch: typeof fetch;
  readonly #now: () => number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #random: () => number;
  readonly #bucket: TokenBucket;

  constructor(options: {
    username: string;
    accessKey: string;
    baseUrl?: string;
    timeoutMs?: number;
    rate?: { capacity: number; refillPerSecond: number };
    deps?: ClientDeps;
  }) {
    if (!options.username || !options.accessKey) {
      throw new BrowserStackError('auth', 'BrowserStack username and access key are required');
    }
    this.#base = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.#auth =
      'Basic ' + Buffer.from(`${options.username}:${options.accessKey}`).toString('base64');
    this.#timeoutMs = Math.min(options.timeoutMs ?? DEFAULT_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);
    this.#fetch = options.deps?.fetch ?? globalThis.fetch;
    this.#now = options.deps?.now ?? Date.now;
    this.#sleep =
      options.deps?.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.#random = options.deps?.random ?? Math.random;
    const rate = options.rate ?? DEFAULT_RATE;
    this.#bucket = new TokenBucket(rate.capacity, rate.refillPerSecond, this.#now, this.#sleep);
  }

  /** `GET /automate/plan.json`: the account's parallel and queue limits, for the budget guard. */
  async plan(): Promise<Plan> {
    return this.#parse(Plan, await this.#call('GET', '/automate/plan.json'));
  }

  /** `GET /automate/sessions/{id}.json`. */
  async session(sessionId: string): Promise<ExternalSession> {
    const body = await this.#call('GET', `/automate/sessions/${hex(sessionId)}.json`);
    return toSession(this.#parse(Wrapped, body).automation_session);
  }

  /**
   * `GET /automate/builds/{id}/sessions.json`, every page (100 a page, at most 1000 sessions). A
   * list shorter than the build's session count is returned as it is: sessions still starting may
   * not be listed yet, and the caller decides what that means.
   */
  async buildSessions(buildId: string): Promise<ExternalSession[]> {
    const id = hex(buildId);
    const sessions: ExternalSession[] = [];
    for (let offset = 0; offset < MAX_SESSIONS; offset += PAGE) {
      const body = await this.#call(
        'GET',
        `/automate/builds/${id}/sessions.json?limit=${PAGE}&offset=${offset}`,
      );
      const page = this.#parse(z.array(Wrapped), body).map((w) => toSession(w.automation_session));
      sessions.push(...page);
      if (page.length < PAGE) break;
    }
    return sessions;
  }

  /** `PUT /automate/sessions/{id}.json` with `{status, reason}` (FR-4: mark pass or fail). */
  async markSession(
    sessionId: string,
    status: 'passed' | 'failed',
    reason: string,
  ): Promise<ExternalSession> {
    const body = await this.#call('PUT', `/automate/sessions/${hex(sessionId)}.json`, {
      status,
      reason: reason.slice(0, MAX_REASON),
    });
    return toSession(this.#parse(Wrapped, body).automation_session);
  }

  #parse<T>(schema: z.ZodType<T>, body: unknown): T {
    const result = schema.safeParse(body);
    if (!result.success) {
      throw new BrowserStackError('bad-response', 'BrowserStack answered with an unexpected shape');
    }
    return result.data;
  }

  /**
   * One call with the rate limiter, a timeout per attempt, and retries for what may pass: a 429
   * (after Retry-After when sent, capped at 60 s), a 5xx, a network error or a timeout, up to 4
   * attempts with 1, 2, 4 s ±20 % backoff. 401, 403 and 404 are answered at once.
   */
  async #call(method: 'GET' | 'PUT', path: string, body?: unknown): Promise<unknown> {
    let lastError: BrowserStackError | null = null;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      await this.#bucket.take();
      let response: Response;
      try {
        response = await this.#fetch(this.#base + path, {
          method,
          headers: {
            Authorization: this.#auth,
            Accept: 'application/json',
            ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          redirect: 'error',
          signal: AbortSignal.timeout(this.#timeoutMs),
        });
      } catch (error) {
        const timedOut = error instanceof Error && error.name === 'TimeoutError';
        lastError = new BrowserStackError(
          timedOut ? 'timeout' : 'unavailable',
          timedOut
            ? `BrowserStack did not answer ${method} ${route(path)} within ${this.#timeoutMs} ms`
            : `BrowserStack could not be reached for ${method} ${route(path)}`,
        );
        await this.#backoff(attempt);
        continue;
      }
      const status = response.status;
      if (status === 401 || status === 403) {
        await response.body?.cancel();
        throw new BrowserStackError(
          status === 401 ? 'auth' : 'forbidden',
          status === 401
            ? 'BrowserStack refused the username or access key (401)'
            : 'BrowserStack refused access for these credentials (403)',
          status,
        );
      }
      if (status === 404) {
        await response.body?.cancel();
        throw new BrowserStackError(
          'not-found',
          `BrowserStack has no ${route(path)} (404)`,
          status,
        );
      }
      if (status === 429) {
        const wait = retryAfterMs(response.headers.get('retry-after'), this.#now());
        await response.body?.cancel();
        lastError = new BrowserStackError('rate-limited', 'BrowserStack rate limit (429)', status);
        if (wait !== null && wait > MAX_RETRY_AFTER_MS) throw lastError;
        if (attempt < MAX_ATTEMPTS) {
          if (wait === null) await this.#backoff(attempt);
          else await this.#sleep(wait);
        }
        continue;
      }
      if (status >= 500) {
        await response.body?.cancel();
        lastError = new BrowserStackError('unavailable', `BrowserStack answered ${status}`, status);
        await this.#backoff(attempt);
        continue;
      }
      if (status < 200 || status >= 300) {
        await response.body?.cancel();
        throw new BrowserStackError('bad-response', `BrowserStack answered ${status}`, status);
      }
      try {
        return (await response.json()) as unknown;
      } catch {
        throw new BrowserStackError(
          'bad-response',
          'BrowserStack answered with a body that is not JSON',
        );
      }
    }
    throw lastError ?? new BrowserStackError('unavailable', 'BrowserStack call failed');
  }

  async #backoff(attempt: number): Promise<void> {
    if (attempt >= MAX_ATTEMPTS) return;
    const base = 1000 * 2 ** (attempt - 1);
    await this.#sleep(Math.round(base * (1 + 0.2 * (2 * this.#random() - 1))));
  }
}

function hex(id: string): string {
  if (!HEX40.test(id)) {
    throw new BrowserStackError('bad-response', 'not a BrowserStack build or session id');
  }
  return id;
}

/** The path without its query, for messages. */
function route(path: string): string {
  return path.split('?')[0] ?? path;
}

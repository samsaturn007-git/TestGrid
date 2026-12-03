import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import {
  BrowserStackError,
  BrowserStackRestClient,
  retryAfterMs,
  TokenBucket,
} from '../../src/browserstack/rest-client.ts';
import { startBrowserStackMock } from '../mocks/browserstack/server.ts';
import type { RunningMock, Scenario } from '../mocks/browserstack/server.ts';

// PRD-09 FR-7, AC-2 (CLOUD-002): the REST client against the HTTP mock of BrowserStack's documented
// API, one scenario per way the service can answer. Mocked, never live. Credentials are fake.

const USER = 'test-only-user';
const KEY = 'test-only-access-key-0123456789abcdef';
const BUILD = 'b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0';
const SESSION = '5e551001' + '0'.repeat(32);

let mock: RunningMock | null = null;
afterEach(async () => {
  await mock?.close();
  mock = null;
});

/** The client against a fresh mock; sleeps are recorded and skipped so retries take no time. */
async function setup(
  scenario: Scenario,
  opts: { failures?: number; key?: string; timeoutMs?: number } = {},
) {
  mock = await startBrowserStackMock({
    scenario,
    username: USER,
    accessKey: KEY,
    ...(opts.failures === undefined ? {} : { failures: opts.failures }),
  });
  const sleeps: number[] = [];
  const client = new BrowserStackRestClient({
    username: USER,
    accessKey: opts.key ?? KEY,
    baseUrl: mock.url,
    ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }),
    rate: { capacity: 100, refillPerSecond: 100 },
    deps: {
      sleep: (ms) => {
        sleeps.push(ms);
        return Promise.resolve();
      },
      random: () => 0.5,
    },
  });
  return { client, sleeps, mock };
}

async function rejectsWith(promise: Promise<unknown>, kind: string, errorClass: string) {
  await assert.rejects(promise, (e: unknown) => {
    assert.ok(e instanceof BrowserStackError, String(e));
    assert.equal(e.kind, kind);
    assert.equal(e.errorClass, errorClass);
    assert.ok(
      !e.message.includes(KEY) && !e.message.includes(USER),
      'no credential in the message',
    );
    return true;
  });
}

describe('BrowserStack REST contract (CLOUD-002)', () => {
  it("success: plan, a build's sessions, one session, and marking it, with basic auth", async () => {
    const { client, mock: m } = await setup('success');
    const plan = await client.plan();
    assert.equal(plan.parallel_sessions_max_allowed, 5);

    const sessions = await client.buildSessions(BUILD);
    assert.equal(sessions.length, 3);
    assert.deepEqual(
      sessions.map((s) => [s.status, s.browser, s.browserVersion]),
      [
        ['done', 'chrome', '131.0'],
        ['failed', 'playwright-webkit', null],
        ['error', 'chrome', '131.0'],
      ],
    );
    assert.equal(sessions[0]?.buildId, BUILD);
    assert.match(
      sessions[0]?.dashboardUrl ?? '',
      /^https:\/\/automate\.browserstack\.com\/builds\//,
    );
    // public_url carries an auth token: it never reaches the caller.
    assert.ok(!JSON.stringify(sessions).includes('auth_token'));

    const one = await client.session(SESSION);
    assert.equal(one.sessionId, SESSION);
    const marked = await client.markSession(SESSION, 'passed', 'all cases passed');
    assert.equal(marked.status, 'passed');

    assert.deepEqual(
      m.requests.map((r) => `${r.method} ${r.path}`),
      [
        'GET /automate/plan.json',
        `GET /automate/builds/${BUILD}/sessions.json?limit=100&offset=0`,
        `GET /automate/sessions/${SESSION}.json`,
        `PUT /automate/sessions/${SESSION}.json`,
      ],
    );
    assert.ok(m.requests.every((r) => r.authorized));
    assert.deepEqual(m.requests[3]?.body, { status: 'passed', reason: 'all cases passed' });
  });

  it('401: CONFIG at once, never retried, no credential in the error', async () => {
    const { client, mock: m } = await setup('success', { key: 'wrong-key-0123456789' });
    await rejectsWith(client.plan(), 'auth', 'CONFIG');
    assert.equal(m.requests.length, 1);
  });

  it('403: CONFIG at once, never retried', async () => {
    const { client, mock: m } = await setup('forbidden');
    await rejectsWith(client.session(SESSION), 'forbidden', 'CONFIG');
    assert.equal(m.requests.length, 1);
  });

  it('429 with Retry-After: waits exactly that long, then succeeds', async () => {
    const { client, sleeps, mock: m } = await setup('rate-limited', { failures: 2 });
    assert.equal((await client.session(SESSION)).sessionId, SESSION);
    assert.equal(m.requests.length, 3);
    assert.deepEqual(sleeps, [1000, 1000]);
  });

  it('429 without Retry-After: backs off 1 s then 2 s, then succeeds', async () => {
    const { client, sleeps, mock: m } = await setup('rate-limited-no-header', { failures: 2 });
    assert.equal((await client.plan()).automate_plan, 'Automate Pro');
    assert.equal(m.requests.length, 3);
    assert.deepEqual(sleeps, [1000, 2000]);
  });

  it('429 that never ends: gives up after 4 attempts as NETWORK', async () => {
    const { client, mock: m } = await setup('rate-limited', { failures: 99 });
    await rejectsWith(client.plan(), 'rate-limited', 'NETWORK');
    assert.equal(m.requests.length, 4);
  });

  it('5xx: retried, then succeeds', async () => {
    const { client, mock: m } = await setup('server-error', { failures: 1 });
    assert.equal((await client.plan()).queued_sessions, 0);
    assert.equal(m.requests.length, 2);
  });

  it('timeout: each attempt is cut at the timeout; gives up as NETWORK, never hangs', async () => {
    const { client, mock: m } = await setup('timeout', { timeoutMs: 150 });
    const started = Date.now();
    await rejectsWith(client.plan(), 'timeout', 'NETWORK');
    assert.equal(m.requests.length, 4);
    assert.ok(Date.now() - started < 3000);
  });

  it('partial: a shorter list and a session still starting are returned as they are', async () => {
    const { client } = await setup('partial');
    const sessions = await client.buildSessions(BUILD);
    assert.equal(sessions.length, 2);
    const starting = sessions[1];
    assert.equal(starting?.status, 'running');
    assert.equal(starting?.dashboardUrl, null);
    assert.equal(starting?.durationSeconds, null);
    assert.equal(starting?.browserVersion, null);
  });

  it('refuses an identifier that is not a BrowserStack id before any request', async () => {
    const { client, mock: m } = await setup('success');
    for (const id of ['../plan', 'abc', `${SESSION}/../x`, '']) {
      await assert.rejects(client.session(id), BrowserStackError);
    }
    assert.equal(m.requests.length, 0);
  });
});

describe('rate limiting and Retry-After', () => {
  it('a Retry-After over 60 s is not waited out', async () => {
    let calls = 0;
    const sleeps: number[] = [];
    const client = new BrowserStackRestClient({
      username: USER,
      accessKey: KEY,
      baseUrl: 'http://bs.test',
      deps: {
        fetch: () => {
          calls++;
          return Promise.resolve(
            new Response('{}', { status: 429, headers: { 'Retry-After': '3600' } }),
          );
        },
        sleep: (ms) => {
          sleeps.push(ms);
          return Promise.resolve();
        },
      },
    });
    await rejectsWith(client.plan(), 'rate-limited', 'NETWORK');
    assert.equal(calls, 1);
    assert.deepEqual(sleeps, []);
  });

  it('reads Retry-After as seconds or an HTTP date', () => {
    const now = Date.parse('2026-12-03T10:00:00Z');
    assert.equal(retryAfterMs('2', now), 2000);
    assert.equal(retryAfterMs('Thu, 03 Dec 2026 10:00:05 GMT', now), 5000);
    assert.equal(retryAfterMs(null, now), null);
    assert.equal(retryAfterMs('soon', now), null);
  });

  it('the token bucket spaces calls once its burst is spent', async () => {
    let clock = 0;
    const sleeps: number[] = [];
    const bucket = new TokenBucket(
      2,
      1,
      () => clock,
      (ms) => {
        sleeps.push(ms);
        clock += ms;
        return Promise.resolve();
      },
    );
    await bucket.take();
    await bucket.take();
    await bucket.take();
    assert.deepEqual(sleeps, [1000]);
  });

  it('the default rate stays under the published 1600 requests per 5 minutes', async () => {
    const { DEFAULT_RATE } = await import('../../src/browserstack/rest-client.ts');
    assert.ok(DEFAULT_RATE.refillPerSecond * 300 + DEFAULT_RATE.capacity < 1600);
  });
});

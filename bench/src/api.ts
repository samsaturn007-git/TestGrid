import { adminAuth } from '../../chaos/src/api.ts';
import { dotenv } from '../../chaos/src/stack.ts';

// The public API on 127.0.0.1, as a developer reaches it (PRD-11 FR-6). Benchmark runs carry
// trigger BENCHMARK and the PASS fixture, so they need TESTGRID_PROFILE=local.

const origin = () => `http://127.0.0.1:${dotenv().API_PORT || '8080'}`;

async function call<T>(method: string, route: string, body?: unknown): Promise<T> {
  const res = await fetch(origin() + '/api/v1' + route, {
    method,
    signal: AbortSignal.timeout(15_000),
    // PRD-12: PUT /scheduler needs the admin scope.
    headers: {
      ...adminAuth(),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${route} answered ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text) as T;
}

export interface RunView {
  id: string;
  status: string;
  suiteRevision: string;
  targets: { id: string; targetKey: string; status: string }[];
}

export interface Sharding {
  mode: 'NONE' | 'PLAYWRIGHT_NATIVE' | 'DURATION_BALANCED';
  shards: number;
}

let project: string | null = null;

async function projectId(): Promise<string> {
  project ??= (await call<{ items: { id: string }[] }>('GET', '/projects')).items[0]?.id ?? null;
  if (!project) throw new Error('the API returned no project');
  return project;
}

export async function createRun(spec: {
  suiteKey: string;
  sharding: Sharding;
  key: string;
}): Promise<RunView> {
  return call<RunView>('POST', `/projects/${await projectId()}/runs`, {
    suiteKey: spec.suiteKey,
    targets: [{ executor: 'LOCAL', engine: 'chromium' }],
    trigger: 'BENCHMARK',
    fixture: { mode: 'PASS', seed: 42 },
    sharding: spec.sharding,
    idempotencyKey: spec.key,
  });
}

export function getRun(id: string): Promise<RunView> {
  return call<RunView>('GET', `/runs/${id}`);
}

export interface SchedulerView {
  policy: 'FIFO' | 'LPT_AGING';
  agingWeight: number;
  globalMaxSessions: number;
}

export function scheduler(): Promise<SchedulerView> {
  return call<SchedulerView>('GET', '/scheduler');
}

/** PUT /scheduler (local profile only, audited with the reason, N54). */
export function setScheduler(next: SchedulerView, reason: string): Promise<SchedulerView> {
  // Only the three writable fields: GET returns more, and the PUT body is parsed strictly.
  return call<SchedulerView>('PUT', '/scheduler', {
    policy: next.policy,
    agingWeight: next.agingWeight,
    globalMaxSessions: next.globalMaxSessions,
    reason,
  });
}

export async function capabilities(): Promise<{ fixturesAllowed: boolean }> {
  return call('GET', '/capabilities');
}

export async function workers(): Promise<{
  items?: {
    executor: string;
    engines: string[];
    state: string;
    slots: number;
    lastSeenAt: string;
  }[];
}> {
  return call('GET', '/workers');
}

export async function suites(): Promise<{ suiteKey: string; revision: string }[]> {
  const page = await call<{ items: { suiteKey: string; revision: string }[] }>(
    'GET',
    `/projects/${await projectId()}/suites`,
  );
  return page.items;
}

export const TERMINAL = ['PASSED', 'FAILED', 'TIMED_OUT', 'INFRA_ERROR', 'CANCELLED'];

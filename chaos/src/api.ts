import { dotenv } from './stack.ts';

// The public API on 127.0.0.1, as a developer reaches it. Runs created by a drill carry trigger
// CHAOS and a fixture, so they need TESTGRID_PROFILE=local (checked by the runner's preflight).

const base = () => `http://127.0.0.1:${dotenv().API_PORT || '8080'}/api/v1`;

/** PRD-12 FR-1: the drills act as the operator, with the admin token from .env (or the shell). */
export function adminAuth(): Record<string, string> {
  const token = process.env.TESTGRID_ADMIN_TOKEN || dotenv().TESTGRID_ADMIN_TOKEN;
  if (!token) throw new Error('set TESTGRID_ADMIN_TOKEN in .env (copy .env.example)');
  return { Authorization: `Bearer ${token}` };
}

async function call<T>(method: string, route: string, body?: unknown): Promise<T> {
  const res = await fetch(base() + route, {
    method,
    signal: AbortSignal.timeout(10_000),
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
  targets: { id: string; targetKey: string; status: string; attemptCount: number }[];
}

let project: string | null = null;

export async function projectId(): Promise<string> {
  project ??= (await call<{ items: { id: string }[] }>('GET', '/projects')).items[0]?.id ?? null;
  if (!project) throw new Error('the API returned no project');
  return project;
}

export async function createRun(spec: {
  suiteKey: string;
  engines: string[];
  mode: 'PASS' | 'TIMEOUT' | 'PRODUCT_DEFECT';
  seed: number;
  key: string;
}): Promise<RunView> {
  return call<RunView>('POST', `/projects/${await projectId()}/runs`, {
    suiteKey: spec.suiteKey,
    targets: spec.engines.map((engine) => ({ executor: 'LOCAL', engine })),
    trigger: 'CHAOS',
    fixture: { mode: spec.mode, seed: spec.seed },
    idempotencyKey: spec.key,
  });
}

export function getRun(id: string): Promise<RunView> {
  return call<RunView>('GET', `/runs/${id}`);
}

export function cancelRun(id: string): Promise<RunView> {
  return call<RunView>('POST', `/runs/${id}/cancel`);
}

export async function capabilities(): Promise<{ fixturesAllowed: boolean }> {
  return call('GET', '/capabilities');
}

export async function workers(): Promise<
  { items?: { executor: string; engines: string[]; state: string }[] } & Record<string, unknown>
> {
  return call('GET', '/workers');
}

export const TERMINAL = ['PASSED', 'FAILED', 'TIMED_OUT', 'INFRA_ERROR', 'CANCELLED'];

/** `/readyz` (N53): the HTTP status, or 0 when the API doesn't answer at all. */
export async function readiness(): Promise<number> {
  try {
    const res = await fetch(`http://127.0.0.1:${dotenv().API_PORT || '8080'}/readyz`, {
      signal: AbortSignal.timeout(3000),
    });
    await res.body?.cancel();
    return res.status;
  } catch {
    return 0;
  }
}

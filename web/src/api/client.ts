import { authHeaders } from './auth.ts';
import type { Problem } from './types.ts';

const API_BASE = '/api/v1';

/**
 * A failed API call. `problem` is the RFC 9457 body when the API sent one; it is null when
 * the request never reached the API (network down, proxy error page, non-JSON body).
 */
export class ApiError extends Error {
  readonly status: number;
  readonly problem: Problem | null;

  constructor(status: number, problem: Problem | null) {
    super(problem ? `${problem.title}: ${problem.detail}` : `Request failed (${status})`);
    this.name = 'ApiError';
    this.status = status;
    this.problem = problem;
  }

  /** 4xx answers won't change on retry; network and 5xx failures might. */
  get retryable(): boolean {
    return this.status === 0 || this.status >= 500;
  }
}

function isProblem(body: unknown): body is Problem {
  return (
    typeof body === 'object' &&
    body !== null &&
    typeof (body as Problem).title === 'string' &&
    typeof (body as Problem).status === 'number'
  );
}

async function send(
  path: string,
  init: RequestInit,
): Promise<{ response: Response; body: unknown }> {
  // PRD-12 FR-8: the static demo answers from its recorded snapshot and never calls fetch: it has
  // no backend and no execution endpoint. Written inline so that every other build drops this
  // branch, and the snapshot with it.
  if (import.meta.env.VITE_TESTGRID_DEMO === '1') {
    const { demoAnswer } = await import('../demo/snapshot.ts');
    const answer = demoAnswer(init.method ?? 'GET', path);
    if (answer.status >= 400) {
      throw new ApiError(answer.status, isProblem(answer.body) ? answer.body : null);
    }
    return { response: new Response(null, { status: answer.status }), body: answer.body };
  }
  let response: Response;
  try {
    response = await fetch(API_BASE + path, {
      ...init,
      headers: { ...(init.headers as Record<string, string> | undefined), ...authHeaders() },
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, null);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, isProblem(body) ? body : null);
  return { response, body };
}

/**
 * PRD-14: an image the API serves only with the bearer token (no signed link), as an object URL
 * the caller must revoke. The static demo has no images.
 */
export async function apiBlobUrl(path: string, signal?: AbortSignal): Promise<string> {
  if (import.meta.env.VITE_TESTGRID_DEMO === '1') throw new ApiError(404, null);
  let response: Response;
  try {
    response = await fetch(API_BASE + path, {
      headers: { Accept: 'image/png', ...authHeaders() },
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, null);
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null);
    throw new ApiError(response.status, isProblem(body) ? body : null);
  }
  return URL.createObjectURL(await response.blob());
}

export async function apiGet<T>(path: string, signal?: AbortSignal): Promise<T> {
  const { body } = await send(path, {
    headers: { Accept: 'application/json' },
    ...(signal ? { signal } : {}),
  });
  return body as T;
}

/** A POST answer: `status` tells a new resource (202) from an idempotent replay (200). */
export interface PostResult<T> {
  status: number;
  data: T;
  replayed: boolean;
}

export async function apiPost<T>(path: string, payload: unknown): Promise<PostResult<T>> {
  const { response, body } = await send(path, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
  });
  return {
    status: response.status,
    data: body as T,
    replayed: response.headers.get('Idempotent-Replay') === 'true',
  };
}

/** DELETE; the answer is the resource as it is afterwards. */
export async function apiDelete<T>(path: string): Promise<T> {
  const { body } = await send(path, { method: 'DELETE', headers: { Accept: 'application/json' } });
  return body as T;
}

/** PUT with a JSON body; the answer is the updated resource. */
export async function apiPut<T>(path: string, payload: unknown): Promise<T> {
  const { body } = await send(path, {
    method: 'PUT',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return body as T;
}

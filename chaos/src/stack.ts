import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// The local Compose stack, driven from the host (PRD-10). Every Compose call runs with
// TESTGRID_CHAOS=enabled so a recreated or restarted service keeps the chaos gate open; the gate
// itself still needs TESTGRID_PROFILE=local in .env (CONFLICT_REGISTER N46).

export const ROOT = path.resolve(import.meta.dirname, '..', '..');
const COMPOSE = ['compose', '-f', 'infra/compose/compose.yaml', '--env-file', '.env'];

export interface Result {
  status: number;
  stdout: string;
  stderr: string;
}

export function compose(
  args: string[],
  options: { env?: Record<string, string>; input?: string; timeoutMs?: number } = {},
): Result {
  const res = spawnSync('docker', [...COMPOSE, ...args], {
    cwd: ROOT,
    env: { ...process.env, TESTGRID_CHAOS: 'enabled', ...options.env },
    input: options.input,
    encoding: 'utf8',
    timeout: options.timeoutMs ?? 300_000,
  });
  return { status: res.status ?? -1, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
}

function must(res: Result, what: string): string {
  if (res.status !== 0) throw new Error(`${what} failed (${res.status}): ${res.stderr.trim()}`);
  return res.stdout;
}

/** `.env` as the stack sees it; values are never printed. */
export function dotenv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(path.join(ROOT, '.env'), 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m?.[1]) out[m[1]] = m[2] ?? '';
  }
  return out;
}

/** Rows of a query as objects (psql in the postgres container, JSON in one line). */
export function sql<T>(query: string): T[] {
  const wrapped = `SELECT coalesce(json_agg(q), '[]'::json) FROM (${query}) q;`;
  const out = must(
    compose(
      [
        'exec',
        '-T',
        'postgres',
        'sh',
        '-c',
        'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1',
      ],
      { input: wrapped },
    ),
    'psql',
  );
  return JSON.parse(out.trim()) as T[];
}

/**
 * A chaos hook on the API's internal port (contracts §7), called with curl inside the API
 * container: the worker token is read there and never leaves it, and no port is published.
 */
export function internal(route: string, body: unknown): { status: number; body: unknown } {
  const res = compose(
    [
      'exec',
      '-T',
      'api',
      'sh',
      '-c',
      `curl -sS -w '\\n%{http_code}' -H "Authorization: Bearer $TESTGRID_WORKER_TOKEN" ` +
        `-H 'Content-Type: application/json' --data-binary @- http://127.0.0.1:8081${route}`,
    ],
    { input: JSON.stringify(body), timeoutMs: 30_000 },
  );
  const out = must(res, `internal ${route}`).trimEnd();
  const cut = out.lastIndexOf('\n');
  const status = Number(out.slice(cut + 1));
  const text = out.slice(0, cut);
  return { status, body: text ? (JSON.parse(text) as unknown) : null };
}

/** Recreates the worker, with a fault point armed or none (`''`), and waits until it is healthy. */
export function recreateWorker(fault: string): void {
  must(
    compose(['up', '-d', '--force-recreate', '--no-deps', '--wait', 'worker'], {
      env: { TG_FAULT_WORKER: fault },
    }),
    `recreate worker (fault ${fault || 'none'})`,
  );
}

export function containerOf(service: string): string {
  return (
    must(compose(['ps', '-aq', service]), `ps ${service}`)
      .trim()
      .split('\n')[0] ?? ''
  );
}

/** `running 0`, `exited 137`, … of the service's container. */
export function containerState(service: string): string {
  const id = containerOf(service);
  if (!id) return 'missing';
  const res = spawnSync('docker', ['inspect', '-f', '{{.State.Status}} {{.State.ExitCode}}', id], {
    encoding: 'utf8',
  });
  return (res.stdout ?? '').trim();
}

export function kill(service: string, signal: 'SIGKILL' | 'SIGSTOP' | 'SIGCONT'): void {
  must(compose(['kill', '-s', signal, service]), `kill -s ${signal} ${service}`);
}

export function restart(service: string): void {
  must(compose(['restart', service]), `restart ${service}`);
}

/** Starts anything stopped and waits until every default service is healthy. */
export function upAndHealthy(): void {
  must(compose(['up', '-d', '--wait']), 'compose up --wait');
}

/** Messages ready plus unacknowledged on a queue (rabbitmqctl in the broker container). */
export function queueDepth(queue: string): number {
  const out = must(
    compose([
      'exec',
      '-T',
      'rabbitmq',
      'rabbitmqctl',
      '-q',
      'list_queues',
      'name',
      'messages_ready',
      'messages_unacknowledged',
    ]),
    'rabbitmqctl list_queues',
  );
  for (const line of out.split('\n')) {
    const [name, ready, unacked] = line.trim().split(/\s+/);
    if (name === queue) return Number(ready) + Number(unacked);
  }
  throw new Error(`queue ${queue} not found`);
}

import { spawn, spawnSync } from 'node:child_process';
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

const DATABASE = /^[a-z][a-z0-9_]{0,62}$/;

/**
 * Rows of a query as objects (psql in the postgres container, JSON in one line). `database`
 * defaults to the stack's own; the validator's self-test points it at a throwaway copy.
 */
export function sql<T>(query: string, database?: string): T[] {
  return JSON.parse(
    psql(`SELECT coalesce(json_agg(q), '[]'::json) FROM (${query}) q;`, database).trim(),
  ) as T[];
}

/** A script through psql, stopping at the first error; returns what psql printed. */
export function psql(script: string, database?: string): string {
  if (database !== undefined && !DATABASE.test(database)) {
    throw new Error(`not a database name: ${database}`);
  }
  return must(
    compose(
      [
        'exec',
        '-T',
        ...(database ? ['-e', `TG_DB=${database}`] : []),
        'postgres',
        'sh',
        '-c',
        'psql -U "$POSTGRES_USER" -d "${TG_DB:-$POSTGRES_DB}" -At -q -v ON_ERROR_STOP=1',
      ],
      { input: script },
    ),
    'psql',
  );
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
  const res = compose(['up', '-d', '--force-recreate', '--no-deps', '--wait', 'worker'], {
    env: { TG_FAULT_WORKER: fault },
  });
  if (res.status !== 0) {
    // Say what the container did, not only that Compose gave up (a sleeping host, an OOM kill,
    // a crash at startup all look the same from the exit code).
    throw new Error(
      `recreate worker (fault ${fault || 'none'}) failed (${res.status}); container ` +
        `${containerState('worker')}; last log: ${lastLog('worker')}`,
    );
  }
}

function lastLog(service: string): string {
  const out = compose(['logs', '--no-log-prefix', '--tail', '3', service], { timeoutMs: 15_000 });
  return out.stdout.trim().split('\n').join(' | ').slice(0, 400) || '(none)';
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

/** `compose restart` without blocking the event loop, so readiness can be polled meanwhile. */
export function restartAsync(service: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', [...COMPOSE, 'restart', service], {
      cwd: ROOT,
      env: { ...process.env, TESTGRID_CHAOS: 'enabled' },
      stdio: 'ignore',
    });
    child.on('error', reject);
    child.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`restart ${service} exited ${code}`)),
    );
  });
}

/** The service's running containers, as `{id, name}` (12-character ids). */
export function containers(service: string): { id: string; name: string }[] {
  const out = must(compose(['ps', '--format', '{{.ID}} {{.Name}}', service]), `ps ${service}`);
  return out
    .split('\n')
    .map((l) => l.trim().split(' '))
    .filter((p) => p.length === 2)
    .map(([id, name]) => ({ id: (id as string).slice(0, 12), name: name as string }));
}

/** Freezes or thaws one container with the cgroup freezer (every process in it, not just PID 1). */
export function freeze(containerId: string, on: boolean): void {
  const res = spawnSync('docker', [on ? 'pause' : 'unpause', containerId], { encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`docker ${on ? 'pause' : 'unpause'} failed: ${res.stderr}`);
}

export function scaleWorkers(n: number): void {
  must(
    compose(['up', '-d', '--no-recreate', '--wait', '--scale', `worker=${n}`, 'worker']),
    `scale worker=${n}`,
  );
}

/** A service's log lines since an ISO time (JSON lines for the API and the workers). */
export function logsSince(service: string, sinceIso: string): string[] {
  return must(compose(['logs', '--no-log-prefix', '--since', sinceIso, service]), `logs ${service}`)
    .split('\n')
    .filter((l) => l.trim() !== '');
}

/** Runs a command in a service's container as its own user (no shell). */
export function execIn(service: string, command: string[]): Result {
  return compose(['exec', '-T', service, ...command]);
}

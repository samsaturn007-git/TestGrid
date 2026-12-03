import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Logger } from 'pino';
import type { WorkerApiClient } from '../api-client.ts';
import { executeAttempt } from '../attempt.ts';
import type { AttemptDeps, Completion } from '../attempt.ts';
import type { ExecutionContext, ExecutionResult, Executor, TargetSpec } from '../executor.ts';
import type { Profile } from '../manifest.ts';
import type { BrowserStackRestClient } from './rest-client.ts';

// PRD-09 FR-4 (ADR-006, CONFLICT_REGISTER N44, N45): runs a claimed suite revision on a
// BrowserStack profile through the official SDK, wrapped around the same Playwright command the
// local executor runs. Everything around it (claim, heartbeats, evidence, completion) is the same.

const HEX40 = /^[0-9a-f]{40}$/;
/** The SDK's documented CLI (`npx browserstack-node-sdk <command>`), from its package `bin`. */
const SDK_RUNNER = 'browserstack-node-sdk/src/bin/runner.js';

export interface BrowserStackCredentials {
  username: string;
  accessKey: string;
}

export interface BrowserStackExecutorDeps {
  attemptDeps: AttemptDeps;
  profiles: readonly Profile[];
  /** From the environment only (FR-9); null when not configured. */
  credentials: BrowserStackCredentials | null;
  api: Pick<WorkerApiClient, 'recordExternalSession'>;
  rest: Pick<BrowserStackRestClient, 'markSession'> | null;
  log: Logger;
  /** The SDK's CLI; resolved from the worker's install by default, null when it isn't there. */
  sdkCliPath?: string | null;
  run?: typeof executeAttempt;
}

/** The SDK's CLI in this install, or null: the default worker image doesn't carry it (N44). */
export function resolveSdkCli(workerRoot: string): string | null {
  // The worker's own node_modules first, then the opt-in cloud-sdk package (worker/cloud-sdk).
  for (const base of [workerRoot, path.join(workerRoot, 'cloud-sdk')]) {
    try {
      return createRequire(path.join(base, 'package.json')).resolve(SDK_RUNNER);
    } catch {
      // not installed here
    }
  }
  return null;
}

/**
 * Added to the suite timeout for a cloud attempt only. Found live (PRD-09 T7): the SDK spends
 * about 25 s on its own setup and starting the BrowserStack Local tunnel before the first test,
 * and that time is not the suite's.
 */
export const CLOUD_STARTUP_MS = 60_000;

/** The folder the suites live in, relative to the worker root (and to the attempt folder). */
export const SUITES_DIR = 'suites';

/**
 * A Playwright config for one attempt's own folder that re-exports the worker's config.
 *
 * Found live (PRD-09 T7): the SDK writes its own files beside the config it is given (the worker
 * root is read-only), and rebuilds the projects and their test files relative to that config's
 * folder; with the tests outside it, its rewrite found none. So the attempt folder is laid out
 * like an ordinary project: a copy of the worker's `suites`, a link to its `node_modules`, and a
 * config that keeps the original relative `testDir`. Only the browser projects are kept (not the demo shop's
 * fixture checks), with one Playwright worker, since each worker is its own BrowserStack session
 * (budget, N45).
 */
export function wrapperConfig(realConfigPath: string): string {
  return [
    '// Generated per attempt by the BrowserStack executor; deleted with the attempt folder.',
    `import base from ${JSON.stringify(realConfigPath)};`,
    `const suites = ${JSON.stringify('./' + SUITES_DIR)};`,
    'export default {',
    '  ...base,',
    '  testDir: suites,',
    '  workers: 1,',
    '  projects: (base.projects ?? []).filter((p) => p.testDir === suites),',
    '};',
    '',
  ].join('\n');
}

function refuse(message: string): Completion {
  return { status: 'INFRA_ERROR', caseResults: [], workerError: { errorClass: 'CONFIG', message } };
}

/**
 * `browserstack.yml` for one attempt (docs/integrations/browserstack.md §2): only the documented
 * keys, every value from the manifest profile or the claim's ids, written as JSON scalars (valid
 * YAML). Credentials are not written: the SDK reads BROWSERSTACK_USERNAME and
 * BROWSERSTACK_ACCESS_KEY from the environment.
 */
export function browserstackYml(profile: Profile, runId: string): string {
  const q = (v: string) => JSON.stringify(v);
  const lines = [
    'framework: playwright',
    `buildName: ${q(`testgrid-${runId}`)}`,
    `projectName: ${q('testgrid')}`,
    'browserstackLocal: true',
    'platforms:',
    `  - os: ${q(profile.os)}`,
    `    osVersion: ${q(profile.osVersion)}`,
    `    browserName: ${q(profile.browserName)}`,
    ...(profile.browserVersion === undefined
      ? []
      : [`    browserVersion: ${q(profile.browserVersion)}`]),
    '    playwrightConfigOptions:',
    // Matches the Playwright project the command selects (--project <engine>).
    `      name: ${q(profile.engine)}`,
  ];
  return lines.join('\n') + '\n';
}

/** The sessions the spec support recorded, one JSON object per line; anything malformed is dropped. */
export function readSessions(file: string): { buildId: string; sessionId: string }[] {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const seen = new Set<string>();
  const sessions: { buildId: string; sessionId: string }[] = [];
  for (const line of text.split('\n')) {
    try {
      const s = JSON.parse(line) as { hashed_id?: unknown; build_hashed_id?: unknown };
      if (
        typeof s.hashed_id === 'string' &&
        typeof s.build_hashed_id === 'string' &&
        HEX40.test(s.hashed_id) &&
        HEX40.test(s.build_hashed_id) &&
        !seen.has(s.hashed_id)
      ) {
        seen.add(s.hashed_id);
        sessions.push({ buildId: s.build_hashed_id, sessionId: s.hashed_id });
      }
    } catch {
      // A partial last line from an interrupted run; the rest still count.
    }
  }
  return sessions;
}

export class BrowserStackExecutor implements Executor {
  readonly id = 'BROWSERSTACK' as const;
  readonly #deps: BrowserStackExecutorDeps;
  readonly #byKey: Map<string, Profile>;

  constructor(deps: BrowserStackExecutorDeps) {
    this.#deps = deps;
    this.#byKey = new Map(deps.profiles.map((p) => [p.profileKey, p]));
  }

  supports(target: TargetSpec): boolean {
    return (
      target.executor === 'BROWSERSTACK' &&
      target.profileKey !== null &&
      this.#byKey.has(target.profileKey)
    );
  }

  async execute(ctx: ExecutionContext, signal: AbortSignal): Promise<ExecutionResult> {
    const { claim } = ctx;
    const profile = this.#byKey.get(claim.profileKey ?? '');
    if (!profile || profile.engine !== claim.engine) {
      return refuse(`profile ${claim.profileKey ?? '(none)'} is not in this worker's manifest`);
    }
    // FR-4 budget guard: the API counted today's sessions on its clock, this one included.
    const budget = claim.cloudBudget;
    if (!budget) return refuse('the claim carries no BrowserStack session budget');
    if (budget.sessionsToday > budget.maxPerDay) {
      return refuse(
        `the daily BrowserStack session budget is spent (${budget.sessionsToday - 1} of ` +
          `${budget.maxPerDay} used today; BROWSERSTACK_MAX_SESSIONS_PER_DAY)`,
      );
    }
    const credentials = this.#deps.credentials;
    if (!credentials) {
      return refuse('BROWSERSTACK_USERNAME and BROWSERSTACK_ACCESS_KEY are not set on this worker');
    }
    const sdk =
      this.#deps.sdkCliPath === undefined
        ? resolveSdkCli(this.#deps.attemptDeps.workerRoot)
        : this.#deps.sdkCliPath;
    if (!sdk) {
      return refuse(
        'the BrowserStack SDK is not installed in this worker image (use worker-cloud)',
      );
    }

    // The SDK reads browserstack.yml from its working directory and writes its own files beside
    // the Playwright config: both are this attempt's folder, so the worker root stays read-only
    // and nothing outlives the attempt. The wrapper config keeps every path on the worker root.
    const dir = mkdtempSync(path.join(tmpdir(), 'tg-bs-'));
    const sessionsFile = path.join(dir, 'sessions.jsonl');
    const configPath = path.join(dir, 'playwright.config.ts');
    writeFileSync(path.join(dir, 'browserstack.yml'), browserstackYml(profile, claim.runId), {
      mode: 0o600,
    });
    writeFileSync(configPath, wrapperConfig(this.#deps.attemptDeps.configPath));
    writeFileSync(path.join(dir, 'package.json'), '{"private":true,"type":"module"}\n');
    // Found live (T7): the SDK starts Playwright with `npx playwright` from this folder, and finds
    // the tests relative to it. The node_modules link makes npx find the worker's pinned
    // Playwright, the suites copy puts the tests under this folder, and npm's offline mode (below)
    // makes sure nothing is ever fetched instead.
    const root = this.#deps.attemptDeps.workerRoot;
    symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
    // A copy, not a link: Playwright resolves a linked testDir to its real path, which would put
    // the tests outside this folder again.
    cpSync(path.join(root, SUITES_DIR), path.join(dir, SUITES_DIR), { recursive: true });
    let completion: Completion;
    try {
      completion = await (this.#deps.run ?? executeAttempt)(
        { ...claim, timeoutMs: claim.timeoutMs + CLOUD_STARTUP_MS },
        {
          ...this.#deps.attemptDeps,
          cliPath: sdk,
          argsPrefix: ['playwright'],
          extraEnv: {
            BROWSERSTACK_USERNAME: credentials.username,
            BROWSERSTACK_ACCESS_KEY: credentials.accessKey,
            TG_BROWSERSTACK_SESSIONS_FILE: sessionsFile,
            npm_config_offline: 'true',
          },
          secrets: [...this.#deps.attemptDeps.secrets, credentials.accessKey],
          runCwd: dir,
          configPath,
        },
        signal,
        ctx.onEvidence,
      );
      await this.#afterRun(ctx, completion, readSessions(sessionsFile));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    return completion;
  }

  /**
   * Records each session under the lease and marks it on BrowserStack. Both are best effort: the
   * completion is TestGrid's own result and never changes because metadata couldn't be written.
   */
  async #afterRun(
    ctx: ExecutionContext,
    completion: Completion,
    sessions: { buildId: string; sessionId: string }[],
  ): Promise<void> {
    const { claim } = ctx;
    const log = this.#deps.log.child({ attemptId: claim.attemptId });
    if (sessions.length === 0) {
      log.warn('no BrowserStack session ids were recorded for this attempt');
      return;
    }
    const failed =
      completion.status !== 'COMPLETED_WITH_RESULTS' ||
      completion.caseResults.some((c) => c.status === 'FAILED' || c.status === 'TIMED_OUT');
    const reason = failed
      ? `TestGrid: ${completion.status}${completion.workerError ? ` (${completion.workerError.errorClass})` : ''}`
      : 'TestGrid: every case passed';
    for (const s of sessions) {
      try {
        await this.#deps.api.recordExternalSession(
          claim.attemptId,
          claim.leaseToken,
          s,
          ctx.traceId ?? '',
        );
      } catch (e) {
        log.warn(
          { sessionId: s.sessionId, err: String(e) },
          'could not record the external session',
        );
      }
      try {
        await this.#deps.rest?.markSession(s.sessionId, failed ? 'failed' : 'passed', reason);
      } catch (e) {
        log.warn(
          { sessionId: s.sessionId, err: String(e) },
          'could not mark the BrowserStack session',
        );
      }
    }
    log.info(
      { sessions: sessions.length, marked: failed ? 'failed' : 'passed' },
      'cloud sessions recorded',
    );
  }
}

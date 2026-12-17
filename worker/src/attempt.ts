import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Claim } from './claim.ts';
import type { ErrorClass } from './classify.ts';
import type { EvidenceBundle } from './evidence.ts';
import type { LoadedSuite } from './manifest.ts';
import { suiteByKey } from './manifest.ts';
import { buildPlaywrightArgs } from './playwright-args.ts';
import { redact } from './redact.ts';
import { mapReport, parseReport, ReportError } from './report.ts';
import type { CaseEvidence, CaseResult, SnapshotCapture } from './report.ts';
import { childEnv, runPlaywright } from './run-playwright.ts';
import { activeTraceparent, inSpan, telemetryEnabled } from './telemetry.ts';
import type { RunOutcome, StopReason } from './run-playwright.ts';

// Turns one claim into one completion payload (contracts §7). Every path ends in a payload:
// a crash, a timeout or an unreadable report becomes an honest non-PASSED status, never a
// silent success.

export type CompletionStatus = 'COMPLETED_WITH_RESULTS' | 'INFRA_ERROR' | 'TIMED_OUT' | 'CANCELLED';

export interface Completion {
  status: CompletionStatus;
  caseResults: CaseResult[];
  workerError: { errorClass: ErrorClass; message: string | null } | null;
}

/** What the Playwright child needs to continue the trace; empty when tracing is off. */
function traceEnv(parent: NodeJS.ProcessEnv): Record<string, string> {
  const traceparent = activeTraceparent();
  if (!telemetryEnabled() || !traceparent) return {};
  const env: Record<string, string> = { TRACEPARENT: traceparent };
  for (const key of ['OTEL_EXPORTER_OTLP_ENDPOINT', 'OTEL_EXPORTER_OTLP_PROTOCOL']) {
    const value = parent[key];
    if (value) env[key] = value;
  }
  return env;
}

export const BROWSER_LAUNCH_FAULT_PATH = '/nonexistent/testgrid-browser-launch-fault';

export interface AttemptDeps {
  suites: readonly LoadedSuite[];
  workerRoot: string;
  configPath: string;
  /** Resolved value of the manifest's baseUrlRef (DEMO_SHOP_INTERNAL). */
  baseUrl: string;
  secrets: readonly string[];
  parentEnv: NodeJS.ProcessEnv;
  /**
   * PRD-06 AC-4 drill (local profile only): a canary secret the spec support puts into the page
   * and the test output, so the scan can prove redaction catches it. Null in normal runs.
   */
  canary?: string | null;
  /**
   * TG_FAULT=browser_launch (local profile only): Playwright looks for its browsers in a folder
   * that doesn't exist, so the launch really fails with "Executable doesn't exist".
   */
  browserLaunchFault?: boolean;
  killGraceMs?: number;
  cliPath?: string;
  onSpawn?: (args: readonly string[]) => void;
  /**
   * PRD-09: the cloud executor runs the same command through the BrowserStack SDK, which takes
   * `playwright test …` after its own CLI and needs its credentials and the sessions file. Both
   * absent for a local run, so the local command and environment are exactly PRD-03's.
   */
  argsPrefix?: readonly string[];
  extraEnv?: Record<string, string>;
  /** The child's working directory; the worker root unless set (the SDK reads its config here). */
  runCwd?: string;
}

function infra(errorClass: ErrorClass, message: string, secrets: readonly string[]): Completion {
  return {
    status: 'INFRA_ERROR',
    caseResults: [],
    workerError: { errorClass, message: redact(message, secrets) },
  };
}

const STOPPED: Record<StopReason, (timeoutMs: number) => Completion> = {
  timeout: (ms) => ({
    status: 'TIMED_OUT',
    caseResults: [],
    workerError: {
      errorClass: 'TEST_TIMEOUT',
      message: `attempt exceeded the suite timeout of ${ms} ms`,
    },
  }),
  cancelled: () => ({
    status: 'CANCELLED',
    caseResults: [],
    workerError: { errorClass: 'CANCELLED', message: 'cancel requested' },
  }),
  shutdown: () => ({
    status: 'INFRA_ERROR',
    caseResults: [],
    workerError: {
      errorClass: 'WORKER_SHUTDOWN',
      message: 'worker shut down before the attempt finished',
    },
  }),
  'lease-lost': () => ({
    status: 'INFRA_ERROR',
    caseResults: [],
    workerError: { errorClass: 'LEASE_EXPIRED', message: 'lease lost while running' },
  }),
};

/**
 * Called once Playwright has finished and the completion is known, while the output directory
 * still exists (it is deleted right after). The worker uploads the evidence here, under the lease.
 * Whatever it does or throws, the returned completion is the same.
 */
export type EvidenceHook = (bundle: EvidenceBundle, completion: Completion) => Promise<void>;

export async function executeAttempt(
  claim: Claim,
  deps: AttemptDeps,
  signal?: AbortSignal,
  onEvidence?: EvidenceHook,
): Promise<Completion> {
  let loaded: LoadedSuite;
  try {
    loaded = suiteByKey(deps.suites, claim.suite.suiteKey);
  } catch {
    return infra(
      'CONFIG',
      `suite ${claim.suite.suiteKey} is not in this worker's manifest`,
      deps.secrets,
    );
  }
  // The worker runs exactly the revision the API claimed, or nothing.
  if (loaded.revision !== claim.suite.revision) {
    return infra(
      'CONFIG',
      `worker has ${claim.suite.suiteKey} revision ${loaded.revision}, the claim is for ${claim.suite.revision}`,
      deps.secrets,
    );
  }

  const dir = mkdtempSync(path.join(tmpdir(), 'tg-attempt-'));
  try {
    const reportFile = path.join(dir, 'report.json');
    let args: string[];
    try {
      args = buildPlaywrightArgs({
        suite: loaded.suite,
        engine: claim.engine,
        caseKeys: claim.caseKeys,
        shard: claim.shard,
        configPath: deps.configPath,
        outputDir: path.join(dir, 'output'),
        ...(telemetryEnabled()
          ? { traceReporter: path.join(deps.workerRoot, 'src', 'otel-reporter.ts') }
          : {}),
      });
    } catch (e) {
      return infra('CONFIG', (e as Error).message, deps.secrets);
    }
    args = [...(deps.argsPrefix ?? []), ...args];
    deps.onSpawn?.(args);
    // PRD-12 FR-5: the child continues this span's trace (TRACEPARENT) and exports its
    // playwright.case spans to the same collector.
    const outcome = await inSpan(
      'playwright.run',
      { attributes: { 'testgrid.engine': claim.engine } },
      async () =>
        runPlaywright({
          args,
          cwd: deps.runCwd ?? deps.workerRoot,
          env: childEnv(deps.parentEnv, {
            ...traceEnv(deps.parentEnv),
            TG_BASE_URL: deps.baseUrl,
            // A run without a fixture still uses the shop's default session (PASS, seed 42).
            TG_FIXTURE_MODE: claim.fixture?.mode ?? 'PASS',
            TG_FIXTURE_SEED: String(claim.fixture?.seed ?? 42),
            PLAYWRIGHT_JSON_OUTPUT_FILE: reportFile,
            ...(deps.canary ? { TG_CANARY: deps.canary } : {}),
            ...(deps.browserLaunchFault
              ? { PLAYWRIGHT_BROWSERS_PATH: BROWSER_LAUNCH_FAULT_PATH }
              : {}),
            ...deps.extraEnv,
          }),
          timeoutMs: claim.timeoutMs,
          ...(deps.killGraceMs === undefined ? {} : { killGraceMs: deps.killGraceMs }),
          ...(signal === undefined ? {} : { signal }),
          ...(deps.cliPath === undefined ? {} : { cliPath: deps.cliPath }),
        }),
    );
    const outputDir = path.join(dir, 'output');
    const { completion, cases, snapshots } = outcome.stoppedBy
      ? { completion: STOPPED[outcome.stoppedBy](claim.timeoutMs), cases: [], snapshots: [] }
      : fromReport(
          claim,
          outcome,
          reportFile,
          deps.secrets,
          deps.workerRoot,
          loaded.suite.cases.map((c) => c.caseKey),
        );
    if (onEvidence) {
      try {
        await onEvidence({ outputDir, cases, snapshots, logTail: outcome.logTail }, completion);
      } catch {
        // The hook logs its own failures; evidence never changes the result.
      }
    }
    return completion;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function fromReport(
  claim: Claim,
  outcome: RunOutcome,
  reportFile: string,
  secrets: readonly string[],
  workerRoot: string,
  suiteCaseKeys: readonly string[],
): { completion: Completion; cases: CaseEvidence[]; snapshots: SnapshotCapture[] } {
  const read = readReport(claim, outcome, reportFile, secrets, workerRoot, suiteCaseKeys);
  // Early exits (no report, unreadable report, nothing ran) are a bare completion with no files.
  return 'completion' in read ? read : { completion: read, cases: [], snapshots: [] };
}

function readReport(
  claim: Claim,
  outcome: RunOutcome,
  reportFile: string,
  secrets: readonly string[],
  workerRoot: string,
  suiteCaseKeys: readonly string[],
): Completion | { completion: Completion; cases: CaseEvidence[]; snapshots: SnapshotCapture[] } {
  let text: string;
  try {
    text = readFileSync(reportFile, 'utf8');
  } catch {
    // FR-7: a process crash without a report is UNKNOWN.
    return infra(
      'UNKNOWN',
      `Playwright exited (code ${outcome.exitCode}, signal ${outcome.exitSignal}) without a report: ${outcome.stderrTail.slice(-500)}`,
      secrets,
    );
  }
  let mapped;
  try {
    mapped = mapReport(parseReport(text), claim.engine, claim.caseKeys, workerRoot, suiteCaseKeys);
  } catch (e) {
    if (!(e instanceof ReportError)) throw e;
    return infra('UNKNOWN', `${e.message} (exit code ${outcome.exitCode})`, secrets);
  }
  // PRD-11 N56: a native shard must run exactly the split the API recorded. Anything else would
  // drop a case between shards or run one twice, so it is a CONFIG error, never a silent loss.
  if (
    claim.shard?.mode === 'PLAYWRIGHT_NATIVE' &&
    (mapped.unclaimed.length > 0 || mapped.missing.length > 0)
  ) {
    const which = `${claim.shard.index + 1}/${claim.shard.count}`;
    return infra(
      'CONFIG',
      `Playwright's --shard=${which} split differs from the claim: ran unclaimed [${mapped.unclaimed.join(', ')}], did not run claimed [${mapped.missing.join(', ')}]`,
      secrets,
    );
  }
  const executed = mapped.cases.filter((c) => c.status !== 'SKIPPED');
  if (executed.length === 0) {
    const why = mapped.globalErrors[0] ?? `no claimed case ran (exit code ${outcome.exitCode})`;
    return infra('CONFIG', why, secrets);
  }
  const failed = executed.filter((c) => c.status === 'FAILED' || c.status === 'TIMED_OUT');
  // Every failure is the browser not starting: an infrastructure fault, not a test result.
  if (
    failed.length > 0 &&
    failed.every((c) => c.errorClass === 'BROWSER_LAUNCH') &&
    failed.length === executed.length
  ) {
    return infra('BROWSER_LAUNCH', failed[0]?.errorMessage ?? 'browser failed to launch', secrets);
  }
  return {
    completion: {
      status: 'COMPLETED_WITH_RESULTS',
      caseResults: mapped.cases.map((c) => ({
        ...c,
        errorMessage: redact(c.errorMessage, secrets),
      })),
      workerError: null,
    },
    cases: mapped.evidence,
    snapshots: mapped.snapshots,
  };
}

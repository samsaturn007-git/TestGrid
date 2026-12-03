import type { Completion, EvidenceHook } from './attempt.ts';
import type { Claim } from './claim.ts';
import type { Engine } from './manifest.ts';

// PRD-09 FR-2: the seam between "a claimed target" and "something that runs it". The worker picks
// an executor per claim; everything around it (claim, heartbeats, evidence upload, completion) is
// the same whichever runs the tests.

export type ExecutorId = 'LOCAL' | 'BROWSERSTACK';

/** What a claim asks to run on. */
export interface TargetSpec {
  executor: ExecutorId;
  engine: Engine;
  /** A cloud target's manifest profile; null for a local target. */
  profileKey: string | null;
}

export interface ExecutionContext {
  claim: Claim;
  /** The delivery's trace, for any API call the executor makes (PRD-09: external sessions). */
  traceId?: string;
  /** Uploads the attempt's evidence under the lease, before the completion (PRD-06). */
  onEvidence?: EvidenceHook;
}

/**
 * Every outcome is a completion payload: a launch failure, a timeout or a remote error is an
 * honest non-PASSED status, never a thrown error the worker would have to guess about.
 */
export type ExecutionResult = Completion;

export interface Executor {
  readonly id: ExecutorId;
  supports(target: TargetSpec): boolean;
  execute(ctx: ExecutionContext, signal: AbortSignal): Promise<ExecutionResult>;
}

export function targetOf(claim: Claim): TargetSpec {
  return { executor: claim.executor, engine: claim.engine, profileKey: claim.profileKey };
}

/** The first executor that supports the target, in the worker's configured order. */
export function pickExecutor(executors: readonly Executor[], target: TargetSpec): Executor | null {
  return executors.find((e) => e.supports(target)) ?? null;
}

/** The completion for a claim no executor on this worker can run. */
export function unsupported(target: TargetSpec): ExecutionResult {
  const what =
    target.executor === 'LOCAL'
      ? `LOCAL ${target.engine}`
      : `${target.executor} profile ${target.profileKey ?? '(none)'}`;
  return {
    status: 'INFRA_ERROR',
    caseResults: [],
    workerError: { errorClass: 'CONFIG', message: `this worker has no executor for ${what}` },
  };
}

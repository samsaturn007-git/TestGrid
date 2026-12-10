import type { ExecutionContext, ExecutionResult, Executor, TargetSpec } from './executor.ts';

/**
 * PRD-12 FR-7: the orchestration-throughput test's executor (worker test mode, local profile
 * only). It runs no browser: every claimed case is reported PASSED with a zero duration, so a load
 * run measures dispatch → claim → start → complete and the database, not Playwright. The
 * completion goes through the same API path as a real one; nothing is skipped on the API side.
 */
export class NoopExecutor implements Executor {
  readonly id = 'LOCAL' as const;

  supports(target: TargetSpec): boolean {
    return target.executor === 'LOCAL' && target.profileKey === null;
  }

  execute(ctx: ExecutionContext): Promise<ExecutionResult> {
    return Promise.resolve({
      status: 'COMPLETED_WITH_RESULTS',
      caseResults: ctx.claim.caseKeys.map((caseKey) => ({
        caseKey,
        status: 'PASSED',
        durationMs: 0,
        retryCount: 0,
        errorClass: null,
        errorMessage: null,
        errorFrames: [],
        startOffsetMs: 0,
      })),
      workerError: null,
    });
  }
}

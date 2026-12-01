import { executeAttempt } from './attempt.ts';
import type { AttemptDeps } from './attempt.ts';
import type { ExecutionContext, ExecutionResult, Executor, TargetSpec } from './executor.ts';

/**
 * PRD-09 FR-2: the PRD-03 runner behind the executor interface, unchanged. It runs the claimed
 * suite revision with the local Playwright CLI and the claim's engine.
 */
export class LocalPlaywrightExecutor implements Executor {
  readonly id = 'LOCAL' as const;
  readonly #deps: AttemptDeps;
  readonly #run: typeof executeAttempt;

  constructor(deps: AttemptDeps, run: typeof executeAttempt = executeAttempt) {
    this.#deps = deps;
    this.#run = run;
  }

  supports(target: TargetSpec): boolean {
    return target.executor === 'LOCAL' && target.profileKey === null;
  }

  execute(ctx: ExecutionContext, signal: AbortSignal): Promise<ExecutionResult> {
    return this.#run(ctx.claim, this.#deps, signal, ctx.onEvidence);
  }
}

import { internal } from './stack.ts';

// A drill (PRD-10 FR-2): setup → inject → wait → validate → teardown. Teardown always runs, so a
// failed iteration leaves the stack as healthy as a passed one.

export interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

export interface Context {
  iteration: number;
  /** A fresh fixture seed per iteration (N49: reseed, never wipe). */
  seed: number;
  log: (message: string) => void;
  /** N48: marks the injected fault on the run's event log, on the database clock. */
  mark: (runId: string, fault: string, targetId?: string) => void;
}

export interface Drill<S> {
  id: string;
  title: string;
  fault: string;
  expected: string;
  setup(ctx: Context): S | Promise<S>;
  inject(ctx: Context, state: S): void | Promise<void>;
  wait(ctx: Context, state: S): void | Promise<void>;
  validate(ctx: Context, state: S): Check[] | Promise<Check[]>;
  teardown(ctx: Context, state: S | undefined): void | Promise<void>;
  /** The drill's run ids, for recovery time and (T4) the timeline. */
  runs(state: S): string[];
}

export function check(name: string, ok: boolean, detail: string): Check {
  return { name, ok, detail };
}

export function markerFor(drillId: string, iteration: number) {
  return (runId: string, fault: string, targetId?: string) => {
    const res = internal('/internal/v1/chaos/markers', {
      runId,
      ...(targetId ? { targetId } : {}),
      drill: drillId,
      fault,
      iteration,
    });
    if (res.status !== 201) {
      throw new Error(`marker refused (${res.status}): ${JSON.stringify(res.body)}`);
    }
  };
}

/**
 * Typed loosely on purpose: a registry of drills with different state types. Each drill keeps its
 * own state type inside its module.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyDrill = Drill<any>;

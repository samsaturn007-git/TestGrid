import type { RunTarget } from '../api/types.ts';
import { EngineMark } from './Engine.tsx';

// PRD-09 FR-6, FR-8: a cloud target is named by its profile, never squeezed into a local engine
// name. Its `engine` is only the profile's launch engine.

type TargetLike = Pick<RunTarget, 'executor' | 'engine' | 'profileKey'>;

export function isCloudTarget(target: TargetLike): boolean {
  return target.executor === 'BROWSERSTACK';
}

/** Timeline targets carry only their key: `browserstack:<profileKey>:0` is a cloud target. */
export function isCloudTargetKey(targetKey: string): boolean {
  return targetKey.startsWith('browserstack:');
}

/** The target's name in text: its engine, or its cloud profile key. */
export function targetName(target: TargetLike): string {
  return isCloudTarget(target) ? (target.profileKey ?? 'cloud profile') : target.engine;
}

/** The "Cloud" tag: BrowserStack ran this target, not a local browser. */
export function CloudBadge() {
  return (
    <span className="inline-flex h-4 items-center rounded-tag border border-info-rim bg-info-tint px-1.5 font-mono text-[10px] font-semibold uppercase leading-none tracking-[0.06em] text-info">
      Cloud
    </span>
  );
}

/** Engine mark and name for a local target; the Cloud tag and profile key for a cloud one. */
export function TargetLabel({ target }: { target: TargetLike }) {
  if (isCloudTarget(target)) {
    return (
      <span className="inline-flex items-center gap-2">
        <CloudBadge />
        <span>{targetName(target)}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-2">
      <EngineMark engine={target.engine} />
      <span>{target.engine}</span>
    </span>
  );
}

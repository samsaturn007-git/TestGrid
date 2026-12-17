import type { RunResponse, ShardingMode } from '../../api/types.ts';
import { StatusBadge } from '../../components/StatusBadge.tsx';
import { TargetLabel } from '../../components/Target.tsx';
import { formatDuration } from '../../lib/time.ts';
import { PREDICTION_SOURCE_LABEL, shardGroups, type ShardGroup } from './model.ts';

// PRD-11 FR-8: the shard view in run detail. Everything is read from the run's targets
// (contracts: `shardIndex`, `shardCount`, `caseKeys`, `predictedMs`, `predictionSource`).

const MODE_TEXT: Record<Exclude<ShardingMode, 'NONE'>, string> = {
  PLAYWRIGHT_NATIVE:
    "Playwright's own --shard split: contiguous slices of the suite's case order, equal in count.",
  DURATION_BALANCED:
    'Duration-balanced: longest predicted case first, each onto the shard with the least predicted time so far.',
};

export function ShardView({ run, live }: { run: RunResponse; live: boolean }) {
  if (run.sharding.mode === 'NONE') return null;
  const groups = shardGroups(run);
  return (
    <section aria-labelledby="shards-h" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="shards-h" className="text-heading">
          Shards
        </h2>
        <span className="text-body-sm text-text-muted">
          <span className="font-mono text-mono-sm text-text-secondary">
            {run.sharding.mode} · {run.sharding.shards}
          </span>{' '}
          · {MODE_TEXT[run.sharding.mode]}
        </span>
      </div>
      {groups.map((group) => (
        <ShardTable key={group.label} group={group} live={live} />
      ))}
    </section>
  );
}

function ShardTable({ group, live }: { group: ShardGroup; live: boolean }) {
  const maxPredicted = Math.max(1, ...group.rows.map((r) => r.target.predictedMs ?? 0));
  const first = group.rows[0]?.target;
  return (
    <div className="overflow-x-auto rounded-panel border border-hairline bg-surface shadow-card">
      <table className="w-full min-w-[720px] border-collapse text-left">
        <caption className="px-4 pt-3 text-left text-body-sm text-text-muted">
          <span className="inline-flex items-center gap-2 font-mono text-mono font-medium text-text">
            {first ? <TargetLabel target={first} /> : group.label}
          </span>
          {' · '}
          <span>
            predicted spread (longest − shortest shard):{' '}
            {group.predictedSpreadMs === null ? 'unknown' : formatDuration(group.predictedSpreadMs)}
            {' · '}actual spread:{' '}
            {group.actualSpreadMs === null
              ? 'when every shard has finished'
              : formatDuration(group.actualSpreadMs)}
          </span>
        </caption>
        <thead>
          <tr className="border-b border-hairline font-mono text-[11px] font-medium uppercase tracking-[0.06em] text-text-muted">
            <th scope="col" className="py-2.5 pl-4 pr-3 font-medium">
              Shard
            </th>
            <th scope="col" className="py-2.5 pr-3 text-right font-medium">
              Cases
            </th>
            <th scope="col" className="py-2.5 pr-3 font-medium">
              Predicted
            </th>
            <th scope="col" className="py-2.5 pr-3 text-right font-medium">
              Ran for
            </th>
            <th scope="col" className="py-2.5 pr-4 font-medium">
              Status
            </th>
          </tr>
        </thead>
        <tbody>
          {group.rows.map(({ target, caseCount, actualMs }) => (
            <tr key={target.id} className="border-b border-hairline-soft last:border-b-0">
              <th scope="row" className="py-2 pl-4 pr-3 text-left font-mono text-mono font-normal">
                {target.shardIndex + 1}/{target.shardCount}
              </th>
              <td className="py-2 pr-3 text-right font-mono text-mono">{caseCount ?? 'all'}</td>
              <td className="py-2 pr-3">
                {target.predictedMs === null || target.predictionSource === null ? (
                  <span className="text-body-sm text-text-muted">no prediction</span>
                ) : (
                  <span className="flex items-center gap-3">
                    {/* Length is the prediction against the group's longest shard. */}
                    <span aria-hidden="true" className="h-2 w-32 shrink-0 rounded-full bg-raised">
                      <span
                        className="block h-2 rounded-full bg-text-muted"
                        style={{ width: `${(100 * target.predictedMs) / maxPredicted}%` }}
                      />
                    </span>
                    <span className="font-mono text-mono-sm">
                      {formatDuration(target.predictedMs)}
                    </span>
                    <span className="text-body-sm text-text-muted">
                      {PREDICTION_SOURCE_LABEL[target.predictionSource]}
                    </span>
                  </span>
                )}
              </td>
              <td className="py-2 pr-3 text-right font-mono text-mono-sm">
                {actualMs === null ? '–' : formatDuration(actualMs)}
              </td>
              <td className="py-2 pr-4">
                <StatusBadge kind="target" status={target.status} size="dense" animate={live} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

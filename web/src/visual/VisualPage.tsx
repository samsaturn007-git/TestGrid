import { Link, useSearchParams } from 'react-router';
import { useVisualComparisons } from '../api/queries.ts';
import type { VisualComparison, VisualReview } from '../api/types.ts';
import { EngineChip } from '../components/Engine.tsx';
import { EmptyState, ErrorState, LoadingState } from '../components/States.tsx';
import { formatAbsolute } from '../lib/time.ts';
import { Page } from '../pages/Page.tsx';
import { OutcomeBadge, pixelSummary, reviewLabel } from './VisualBadges.tsx';

// PRD-14 FR-4: the review queue. Screenshots waiting for a decision come first by default; every
// row opens the three-pane comparison. Filters live in the address, like the other lists.

const REVIEWS: (VisualReview | 'ALL')[] = [
  'UNREVIEWED',
  'ALL',
  'APPROVED',
  'REJECTED',
  'NOT_NEEDED',
];

function Row({ c }: { c: VisualComparison }) {
  return (
    <tr className="border-b border-hairline-soft last:border-0">
      <td className="px-3 py-2">
        <Link to={`/visual/${c.id}`} className="font-mono text-mono-sm text-text underline">
          {c.key.caseKey} · {c.key.snapshotName}
        </Link>
        <div className="font-mono text-[11px] text-text-muted">{c.key.suiteKey}</div>
      </td>
      <td className="px-3 py-2">
        <EngineChip engine={c.key.engine} />
      </td>
      <td className="px-3 py-2 font-mono text-mono-sm">{c.key.viewport}</td>
      <td className="px-3 py-2">
        <OutcomeBadge outcome={c.outcome} />
      </td>
      <td className="px-3 py-2 font-mono text-mono-sm">{pixelSummary(c)}</td>
      <td className="px-3 py-2 text-body-sm">
        {reviewLabel(c.review)}
        {c.stale ? <span className="text-warning"> · baseline changed since</span> : null}
      </td>
      <td className="px-3 py-2">
        <Link to={`/runs/${c.runId}`} className="font-mono text-mono-sm underline">
          {c.runId.slice(0, 8)}
        </Link>
      </td>
      <td className="px-3 py-2 font-mono text-[11px] text-text-muted">
        {formatAbsolute(c.createdAt)}
      </td>
    </tr>
  );
}

export function VisualPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('review');
  const review: VisualReview | null =
    raw === 'ALL'
      ? null
      : raw && REVIEWS.includes(raw as VisualReview)
        ? (raw as VisualReview)
        : 'UNREVIEWED';
  const runId = params.get('runId');
  const list = useVisualComparisons({ review, runId });

  const select = (value: string) => {
    const next = new URLSearchParams(params);
    next.set('review', value);
    setParams(next, { replace: true });
  };

  return (
    <Page
      title="Visual review"
      description="Screenshots compared with their approved baselines. A change waits here until someone with baseline:write approves it as the new baseline or rejects it."
    >
      <div className="flex flex-wrap items-center gap-3">
        <label htmlFor="visual-review" className="text-body-sm text-text-secondary">
          Review state
        </label>
        <select
          id="visual-review"
          value={review ?? 'ALL'}
          onChange={(e) => select(e.target.value)}
          className="h-8 rounded-chip border border-hairline-strong bg-canvas px-2 font-mono text-mono-sm text-text"
        >
          {REVIEWS.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
        {runId ? (
          <span className="font-mono text-mono-sm text-text-muted">
            run {runId.slice(0, 8)} ·{' '}
            <Link to="/visual" className="underline">
              all runs
            </Link>
          </span>
        ) : null}
      </div>
      {list.isPending ? <LoadingState label="Loading comparisons…" /> : null}
      {list.error ? <ErrorState error={list.error} /> : null}
      {list.data && list.data.items.length === 0 ? (
        <EmptyState title={review === 'UNREVIEWED' ? 'Nothing to review' : 'No comparisons'}>
          {review === 'UNREVIEWED'
            ? 'Every captured screenshot matches its baseline or has been reviewed. Run the visual-smoke suite to capture new ones.'
            : 'No screenshot comparison matches these filters.'}
        </EmptyState>
      ) : null}
      {list.data && list.data.items.length > 0 ? (
        <div className="overflow-x-auto rounded-panel border border-hairline bg-surface shadow-card">
          <table className="w-full text-left text-body-sm">
            <caption className="sr-only">Screenshot comparisons, newest first</caption>
            <thead className="border-b border-hairline text-text-muted">
              <tr>
                {[
                  'Snapshot',
                  'Engine',
                  'Viewport',
                  'Outcome',
                  'Pixels',
                  'Review',
                  'Run',
                  'When',
                ].map((h) => (
                  <th key={h} scope="col" className="px-3 py-2 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {list.data.items.map((c) => (
                <Row key={c.id} c={c} />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Page>
  );
}

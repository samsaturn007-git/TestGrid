import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router';
import { ApiError } from '../api/client.ts';
import {
  useReviewComparison,
  useVisualBaseline,
  useVisualComparison,
  useVisualImage,
} from '../api/queries.ts';
import type { VisualComparison } from '../api/types.ts';
import { primaryButton, secondaryButton } from '../components/buttons.ts';
import { EngineChip } from '../components/Engine.tsx';
import { ErrorState, LoadingState } from '../components/States.tsx';
import { isDemo } from '../demo/mode.ts';
import { formatAbsolute } from '../lib/time.ts';
import { Page } from '../pages/Page.tsx';
import { OutcomeBadge, pixelSummary, reviewLabel } from './VisualBadges.tsx';

// PRD-14 FR-4: baseline, current and diff side by side, a slider that wipes the current capture
// over the baseline, and the decision. Approving makes the capture the next baseline version for
// its key (the old version is kept); rejecting leaves the baseline as it is. Both need a reason
// and the baseline:write scope, and land in the audit history at the bottom.

const heading = 'font-mono text-[11px] font-medium uppercase tracking-[0.06em] text-text-muted';
type Pane = 'baseline' | 'current' | 'diff';

function imagePath(c: VisualComparison, pane: Pane): string | null {
  return c.images[pane] ? `/visual/comparisons/${c.id}/images/${pane}` : null;
}

/** An object URL for one pane, revoked when the pane goes away. */
function useImage(path: string | null) {
  const image = useVisualImage(path);
  const url = image.data;
  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url]);
  return image;
}

function ImagePane({
  c,
  pane,
  title,
  empty,
}: {
  c: VisualComparison;
  pane: Pane;
  title: string;
  empty: string;
}) {
  const image = useImage(imagePath(c, pane));
  const alt = `${title}: ${c.key.snapshotName} on ${c.key.engine} at ${c.key.viewport}`;
  return (
    <figure className="flex min-w-0 flex-col gap-1.5">
      <figcaption className={heading}>{title}</figcaption>
      <div className="flex min-h-40 items-center justify-center overflow-hidden rounded-card border border-hairline bg-canvas">
        {imagePath(c, pane) === null ? (
          <p className="p-4 text-body-sm text-text-muted">{empty}</p>
        ) : image.error ? (
          <p role="alert" className="p-4 text-body-sm text-danger">
            The image could not be loaded.
          </p>
        ) : image.data ? (
          <img src={image.data} alt={alt} className="block h-auto w-full" />
        ) : (
          <p className="p-4 text-body-sm text-text-muted">Loading…</p>
        )}
      </div>
    </figure>
  );
}

/** The current capture over the baseline, revealed from the left up to the slider. */
function SliderOverlay({ c }: { c: VisualComparison }) {
  const [position, setPosition] = useState(50);
  const sliderId = useId();
  const baseline = useImage(imagePath(c, 'baseline'));
  const current = useImage(imagePath(c, 'current'));
  if (!c.images.baseline || !c.images.current || c.sizeMismatch) {
    return (
      <p className="text-body-sm text-text-muted">
        {c.sizeMismatch
          ? 'The overlay needs two images of the same size; this capture changed size.'
          : 'The overlay needs both a baseline and a stored capture.'}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="relative overflow-hidden rounded-card border border-hairline bg-canvas">
        {baseline.data ? (
          <img
            src={baseline.data}
            alt={`Baseline under the overlay: ${c.key.snapshotName}`}
            className="block h-auto w-full"
          />
        ) : null}
        {current.data ? (
          <img
            src={current.data}
            alt={`Current capture over the baseline, shown up to ${position} %`}
            className="absolute inset-0 block h-auto w-full"
            style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
          />
        ) : null}
        <div
          aria-hidden="true"
          className="absolute inset-y-0 w-0.5 bg-focus"
          style={{ left: `${position}%` }}
        />
      </div>
      <label htmlFor={sliderId} className="text-body-sm text-text-secondary">
        Current capture shown up to {position} % from the left (the baseline is to the right)
      </label>
      <input
        id={sliderId}
        type="range"
        min={0}
        max={100}
        step={1}
        value={position}
        onChange={(e) => setPosition(Number(e.target.value))}
      />
    </div>
  );
}

function ReviewForm({ c }: { c: VisualComparison }) {
  const review = useReviewComparison(c.id);
  const [reason, setReason] = useState('');
  const reasonId = useId();
  const problem = review.error instanceof ApiError ? review.error.problem : null;
  const [verb, setVerb] = useState<'approve' | 'reject' | null>(null);

  const send = (event: FormEvent, chosen: 'approve' | 'reject') => {
    event.preventDefault();
    setVerb(chosen);
    review.mutate({ verb: chosen, body: { reason } }, { onSuccess: () => setReason('') });
  };

  return (
    <form
      aria-labelledby="review"
      onSubmit={(e) => send(e, 'approve')}
      className="flex flex-col gap-2.5 rounded-card border border-hairline bg-surface p-4"
    >
      <h2 id="review" className="text-body font-semibold">
        Decide
      </h2>
      <p className="text-body-sm text-text-secondary">
        {c.baseline
          ? `Approving makes this capture version ${c.baseline.baselineVersion + 1} of the baseline; version ${c.baseline.baselineVersion} is kept.`
          : 'Approving makes this capture version 1 of the baseline.'}{' '}
        Rejecting keeps the baseline as it is.
      </p>
      {c.stale ? (
        <p role="note" className="text-body-sm text-warning">
          The baseline changed after this capture was compared, so it can’t be approved. Review a
          newer comparison, or reject this one.
        </p>
      ) : null}
      <label htmlFor={reasonId} className="text-body-sm text-text-secondary">
        Reason <span className="text-text-muted">required, kept in the audit log</span>
      </label>
      <textarea
        id={reasonId}
        required
        maxLength={500}
        rows={3}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className="resize-none rounded-chip border border-hairline-strong bg-canvas p-2 text-body-sm text-text"
      />
      <span className="self-end font-mono text-[11px] text-text-muted">{reason.length} / 500</span>
      {problem ? (
        <p role="alert" className="text-body-sm text-danger">
          {problem.status === 403
            ? `${problem.detail} Approving and rejecting need a token with baseline:write.`
            : problem.detail}
          {problem.errors?.map((e) => ` ${e.field}: ${e.message}.`).join('')}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          className={primaryButton}
          disabled={review.isPending || reason.trim() === '' || c.stale}
          aria-busy={review.isPending && verb === 'approve'}
        >
          Approve as new baseline
        </button>
        <button
          type="button"
          className={secondaryButton}
          disabled={review.isPending || reason.trim() === ''}
          aria-busy={review.isPending && verb === 'reject'}
          onClick={(e) => send(e, 'reject')}
        >
          Reject
        </button>
      </div>
    </form>
  );
}

function Decision({ c }: { c: VisualComparison }) {
  if (c.review === 'UNREVIEWED') return isDemo() ? null : <ReviewForm c={c} />;
  return (
    <section
      aria-labelledby="decision"
      className="flex flex-col gap-1.5 rounded-card border border-hairline bg-surface p-4"
    >
      <h2 id="decision" className="text-body font-semibold">
        Decision
      </h2>
      <p role="status" className="text-body-sm text-text-secondary">
        {c.review === 'NOT_NEEDED'
          ? 'Matched its baseline within the thresholds: nothing to decide.'
          : `${c.review === 'APPROVED' ? 'Approved' : 'Rejected'} by ${c.reviewedBy ?? '?'} on ${c.reviewedAt ? formatAbsolute(c.reviewedAt) : '?'}: “${c.reviewReason ?? ''}”.`}
      </p>
      {c.approvedBaselineId ? <BaselineVersions baselineId={c.approvedBaselineId} /> : null}
    </section>
  );
}

function BaselineVersions({ baselineId }: { baselineId: string }) {
  const detail = useVisualBaseline(baselineId);
  if (!detail.data) return null;
  return (
    <ul aria-label="Baseline versions" className="flex flex-col gap-1 font-mono text-mono-sm">
      {detail.data.versions.map((v) => (
        <li key={v.id}>
          v{v.baselineVersion} {v.active ? '(active)' : '(kept)'} · {v.browserVersion} ·{' '}
          {v.approvedBy} · {formatAbsolute(v.createdAt)}
        </li>
      ))}
    </ul>
  );
}

function Comparison({ c }: { c: VisualComparison }) {
  return (
    <>
      <section aria-label="Summary" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-3">
          <OutcomeBadge outcome={c.outcome} />
          <EngineChip engine={c.key.engine} />
          <span className="font-mono text-mono-sm">{pixelSummary(c)}</span>
          <span className="text-body-sm text-text-muted">{reviewLabel(c.review)}</span>
        </div>
        <p className="text-body-sm text-text-secondary">
          {c.key.suiteKey} · {c.key.caseKey} · snapshot{' '}
          <span className="font-mono">{c.key.snapshotName}</span> · {c.key.viewport} · fixture{' '}
          {c.key.fixtureMode} ·{' '}
          <Link to={`/runs/${c.runId}`} className="underline">
            run {c.runId.slice(0, 8)}
          </Link>
        </p>
        <p className="font-mono text-[11px] text-text-muted">
          browser {c.browserVersion}
          {c.baseline
            ? ` · baseline v${c.baseline.baselineVersion} from ${c.baseline.browserVersion}`
            : ''}{' '}
          · pixel threshold {c.pixelThreshold} · max diff ratio {c.maxDiffRatio} · captured{' '}
          {formatAbsolute(c.createdAt)}
        </p>
        {c.outcome === 'VERSION_MISMATCH' ? (
          <p role="note" className="text-body-sm text-warning">
            The baseline was captured by browser {c.baseline?.browserVersion}; this capture by{' '}
            {c.browserVersion}. Pixels from different browser builds are not evidence of a change,
            so this needs a decision whatever the count says.
          </p>
        ) : null}
      </section>
      <section aria-labelledby="panes" className="flex flex-col gap-1.5">
        <h2 id="panes" className={heading}>
          Baseline · current · diff
        </h2>
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <ImagePane c={c} pane="baseline" title="Baseline" empty="No baseline yet." />
          <ImagePane
            c={c}
            pane="current"
            title="Current"
            empty="Matched the baseline: no separate copy was kept."
          />
          <ImagePane
            c={c}
            pane="diff"
            title="Diff"
            empty={
              c.outcome === 'NO_BASELINE'
                ? 'Nothing to compare with yet.'
                : c.sizeMismatch
                  ? 'Sizes differ: no pixel diff.'
                  : 'No diff image for a match.'
            }
          />
        </div>
        <p className="text-body-sm text-text-muted">
          In the diff, red pixels differ by more than the pixel threshold; the rest is the baseline,
          faded.
        </p>
      </section>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <section aria-labelledby="overlay" className="flex flex-col gap-1.5">
          <h2 id="overlay" className={heading}>
            Slider overlay
          </h2>
          <SliderOverlay c={c} />
        </section>
        <Decision c={c} />
      </div>
      <section aria-labelledby="audit" className="flex flex-col gap-1.5">
        <h2 id="audit" className={heading}>
          Audit history
        </h2>
        {c.audit.length === 0 ? (
          <p className="text-body-sm text-text-muted">No decision recorded yet.</p>
        ) : (
          <ul className="flex flex-col gap-1 font-mono text-mono-sm text-text-secondary">
            {c.audit.map((a) => (
              <li key={a.id}>
                {formatAbsolute(a.occurredAt)} · {a.actor} · {a.action}
                {typeof a.metadata.toVersion === 'number' ? ` → v${a.metadata.toVersion}` : ''} · “
                {typeof a.metadata.reason === 'string' ? a.metadata.reason : ''}”
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

export function ComparisonPage() {
  const { comparisonId = '' } = useParams();
  const comparison = useVisualComparison(comparisonId);
  return (
    <Page title="Visual comparison">
      <Link to="/visual" className={`${secondaryButton} self-start`}>
        Review queue
      </Link>
      {comparison.isPending ? <LoadingState label="Loading comparison…" /> : null}
      {comparison.error ? <ErrorState error={comparison.error} /> : null}
      {comparison.data ? <Comparison c={comparison.data} /> : null}
    </Page>
  );
}

import type { VisualOutcome, VisualReview } from '../api/types.ts';

// PRD-14: the outcome of one comparison and its review, each with its text (never colour alone).

const OUTCOME: Record<VisualOutcome, { label: string; tone: string }> = {
  MATCH: { label: 'MATCH', tone: 'border-success-rim bg-success-tint text-success' },
  DIFF: { label: 'DIFF', tone: 'border-danger-rim bg-danger-tint text-danger' },
  NO_BASELINE: { label: 'NO_BASELINE', tone: 'border-info-rim bg-info-tint text-info' },
  VERSION_MISMATCH: {
    label: 'VERSION_MISMATCH',
    tone: 'border-warning-rim bg-warning-tint text-warning',
  },
};

const REVIEW: Record<VisualReview, string> = {
  NOT_NEEDED: 'no review needed',
  UNREVIEWED: 'waiting for review',
  APPROVED: 'approved',
  REJECTED: 'rejected',
};

const chip = 'inline-flex items-center rounded-chip border px-1.5 py-0.5 font-mono text-[11px]';

export function OutcomeBadge({ outcome }: { outcome: VisualOutcome }) {
  const o = OUTCOME[outcome];
  return (
    <span role="img" aria-label={`Visual outcome: ${o.label}`} className={`${chip} ${o.tone}`}>
      {o.label}
    </span>
  );
}

export function reviewLabel(review: VisualReview): string {
  return REVIEW[review];
}

/** "4 800 of 921 600 px (0.52 %)", or why nothing was counted. */
export function pixelSummary(c: {
  outcome: VisualOutcome;
  diffPixels: number | null;
  totalPixels: number;
  sizeMismatch: boolean;
}): string {
  if (c.outcome === 'NO_BASELINE') return 'no baseline yet';
  if (c.sizeMismatch) return 'the image size changed';
  if (c.diffPixels === null) return 'not compared';
  const pct = (100 * c.diffPixels) / c.totalPixels;
  return `${c.diffPixels.toLocaleString('en-US')} of ${c.totalPixels.toLocaleString('en-US')} px (${pct.toFixed(2)} %)`;
}

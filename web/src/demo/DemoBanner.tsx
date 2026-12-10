import meta from '../../../demo-data/meta.json' with { type: 'json' };

/**
 * PRD-12 FR-8: always visible in the static demo. The data is a recording of real local runs, and
 * nothing on this page can start, change or cancel anything.
 */
export function DemoBanner() {
  const captured = new Date(meta.capturedAt).toISOString().slice(0, 10);
  return (
    <div
      role="note"
      aria-label="Recorded sample"
      className="border-b border-hairline-soft bg-surface px-6 py-2 text-body-sm text-text-secondary"
    >
      <strong className="font-semibold text-text">Recorded sample.</strong> A read-only demo of
      TestGrid with data captured on {captured} from real runs on a local stack. There is no
      backend: nothing can be run, changed or downloaded here.
    </div>
  );
}

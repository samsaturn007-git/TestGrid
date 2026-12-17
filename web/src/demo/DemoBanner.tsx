import { IconInfoCircleFilled } from '@tabler/icons-react';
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
      className="flex items-start gap-2.5 border-b border-info-rim/60 bg-info-tint/60 px-4 py-2 text-body-sm text-text-secondary md:px-6"
    >
      <IconInfoCircleFilled size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-info" />
      <p>
        <strong className="font-semibold text-text">Recorded sample.</strong> A read-only demo of
        TestGrid with data captured on {captured} from real runs on a local stack. There is no
        backend: nothing can be run, changed or downloaded here.
      </p>
    </div>
  );
}

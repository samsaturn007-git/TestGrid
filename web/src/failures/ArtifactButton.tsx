import { useState } from 'react';
import { freshArtifactLink } from '../api/queries.ts';
import type { ArtifactView } from '../api/types.ts';

// PRD-07 FR-7: download one artifact through a fresh signed link. Shared with the PRD-15
// explain panel, whose citations point at the same artifacts.

const ARTIFACT_LABEL: Record<ArtifactView['kind'], string> = {
  SCREENSHOT: 'screenshot',
  TRACE: 'trace',
  LOG: 'log',
};

export function ArtifactButton({ artifact }: { artifact: ArtifactView }) {
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');
  const label = ARTIFACT_LABEL[artifact.kind];
  if (artifact.state !== 'AVAILABLE') {
    return (
      <span className="font-mono text-[11px] text-text-muted">
        {label} {artifact.state}
      </span>
    );
  }
  return (
    <button
      type="button"
      className="whitespace-nowrap font-mono text-[11px] text-info underline-offset-2 hover:underline aria-busy:opacity-70"
      aria-busy={state === 'busy'}
      onClick={() => {
        setState('busy');
        freshArtifactLink(artifact.id).then(
          (link) => {
            setState('idle');
            // Content-Disposition: attachment, so the page stays and the file downloads.
            window.location.assign(link.url);
          },
          () => setState('failed'),
        );
      }}
    >
      {state === 'failed' ? `${label}: link failed, retry` : `download ${label}`}
    </button>
  );
}

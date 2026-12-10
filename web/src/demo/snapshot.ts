import meta from '../../../demo-data/meta.json' with { type: 'json' };
import responses from '../../../demo-data/responses.json' with { type: 'json' };
import { answer } from './recorded.ts';
import type { DemoAnswer, DemoSnapshot } from './recorded.ts';

// PRD-12 FR-8: the recorded sample, bundled only into the demo build (client.ts imports this
// module behind the build-time VITE_TESTGRID_DEMO check).
export const snapshot: DemoSnapshot = {
  capturedAt: meta.capturedAt,
  source: meta.source,
  responses,
};

export function demoAnswer(method: string, path: string): DemoAnswer {
  return answer(snapshot, method, path);
}

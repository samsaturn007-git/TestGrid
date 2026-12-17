import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import type { Logger } from 'pino';
import { ApiError } from './api-client.ts';
import type { WorkerApiClient } from './api-client.ts';
import type { Completion } from './attempt.ts';
import { fileInside, MAX_BYTES } from './evidence.ts';
import type { SnapshotCapture } from './report.ts';

// PRD-14 FR-2: after the results are known and before `complete`, upload each screenshot a spec
// captured, under the lease. The API compares it with the approved baseline and answers with the
// outcome, which is logged. Like evidence, nothing here can change the attempt's result: a refused
// or failed upload is a warning and the attempt completes as it would have without it.

export interface SnapshotContext {
  api: Pick<WorkerApiClient, 'uploadSnapshot'>;
  attemptId: string;
  leaseToken: string;
  traceId: string;
  log: Logger;
}

export interface SnapshotSummary {
  compared: number;
  skipped: number;
  failed: number;
}

/** Only an attempt that ran its cases has screenshots worth comparing. */
export function hasSnapshots(completion: Completion): boolean {
  return completion.status === 'COMPLETED_WITH_RESULTS';
}

export async function uploadSnapshots(
  ctx: SnapshotContext,
  outputDir: string,
  snapshots: readonly SnapshotCapture[],
  completion: Completion,
): Promise<SnapshotSummary> {
  const summary: SnapshotSummary = { compared: 0, skipped: 0, failed: 0 };
  if (!hasSnapshots(completion)) return summary;
  for (const shot of snapshots) {
    const where = { caseKey: shot.caseKey, name: shot.name };
    // The report comes from the child process: the same checks as evidence files, one handle.
    const file = await fileInside(outputDir, shot.path);
    const handle = file
      ? await open(file, constants.O_RDONLY | constants.O_NOFOLLOW).catch(() => null)
      : null;
    if (!handle) {
      summary.skipped++;
      ctx.log.warn(
        { ...where, reason: 'not a regular file inside the output' },
        'snapshot skipped',
      );
      continue;
    }
    let bytes: Buffer;
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size === 0 || stat.size > MAX_BYTES.SCREENSHOT) {
        summary.skipped++;
        ctx.log.warn({ ...where, bytes: stat.size }, 'snapshot skipped: size out of range');
        continue;
      }
      bytes = await handle.readFile();
    } finally {
      await handle.close();
    }
    try {
      const compared = await ctx.api.uploadSnapshot(
        ctx.attemptId,
        ctx.leaseToken,
        {
          caseKey: shot.caseKey,
          name: shot.name,
          viewport: shot.viewport,
          browserVersion: shot.browserVersion,
          file: new Blob([new Uint8Array(bytes)], { type: 'image/png' }),
        },
        ctx.traceId,
      );
      summary.compared++;
      ctx.log.info(
        {
          ...where,
          comparisonId: compared.id,
          outcome: compared.outcome,
          diffPixels: compared.diffPixels,
        },
        'snapshot compared',
      );
    } catch (e) {
      summary.failed++;
      ctx.log.warn(
        { ...where, err: e instanceof Error ? `${e.name}: ${e.message}` : String(e) },
        'snapshot upload failed; the result is unaffected',
      );
      // The lease is gone or the attempt finished: every further upload would be refused too.
      if (e instanceof ApiError && [404, 409, 410].includes(e.status)) break;
    }
  }
  return summary;
}

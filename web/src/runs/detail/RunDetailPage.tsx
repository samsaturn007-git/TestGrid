import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import {
  isTerminal,
  useRun,
  useRunExternalSessions,
  useRunResults,
  useRunTimeline,
  useSuite,
} from '../../api/queries.ts';
import type { RunResponse } from '../../api/types.ts';
import { secondaryButton } from '../../components/buttons.ts';
import { ErrorState, LoadingState } from '../../components/States.tsx';
import { formatAbsolute } from '../../lib/time.ts';
import { AttemptsList } from './AttemptsList.tsx';
import { CaseDrawer } from './CaseDrawer.tsx';
import { ExternalSessions } from './ExternalSessions.tsx';
import { Timeline } from './Timeline.tsx';
import { BrowserMatrix } from './BrowserMatrix.tsx';
import { CaseTable } from './CaseTable.tsx';
import { buildMatrix, latestAttempt, tally } from './model.ts';
import { RunHeader } from './RunHeader.tsx';
import { ShardView } from './ShardView.tsx';
import { useRunEvents, type LiveMode } from '../useRunEvents.ts';
import { LiveNote } from './LiveNote.tsx';
import { QualityPanel } from '../../quality/QualityPanel.tsx';
import { isDemo } from '../../demo/mode.ts';

/**
 * Changes whenever anything the results depend on changes, so results are refetched exactly
 * when the run moves on, not on a timer of their own.
 */
function resultsVersion(run: RunResponse): string {
  return [
    run.status,
    ...run.targets.map(
      (t) => `${t.id}:${t.status}:${t.attemptCount}:${t.latestAttempt?.status ?? '-'}`,
    ),
  ].join('|');
}

/** Keyed by run, so moving to another run starts from fresh live state and page state. */
export function RunDetailRoute() {
  const { runId = '' } = useParams();
  return <RunDetailPage key={runId} runId={runId} />;
}

/**
 * `/runs/:runId` (PRD-05 FR-2, FR-3; PRD-06 FR-7, FR-8): header and actions, matrix (a case opens
 * its drawer), attempts, timeline, cases, live.
 */
export function RunDetailPage({ runId }: { runId: string }) {
  const [mode, setMode] = useState<LiveMode>('connecting');
  const run = useRun(runId, mode === 'polling');
  const data = run.data;
  // PRD-12 FR-8: the static demo has no event stream to open.
  useRunEvents(runId, !isDemo() && data !== undefined && !isTerminal(data.status), setMode);
  const results = useRunResults(runId, data ? resultsVersion(data) : undefined);
  const suite = useSuite(data?.suiteId ?? '', data !== undefined);
  const timeline = useRunTimeline(
    runId,
    data ? resultsVersion(data) : undefined,
    data !== undefined && !isTerminal(data.status),
  );
  // PRD-09: only a run with a cloud target asks for its BrowserStack sessions.
  const hasCloud = data?.targets.some((t) => t.executor === 'BROWSERSTACK') ?? false;
  const cloudSessions = useRunExternalSessions(
    runId,
    data && hasCloud ? resultsVersion(data) : undefined,
  );
  const [open, setOpen] = useState<{ targetId: string; caseKey: string } | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const shortId = runId.slice(0, 8);

  if (!data) {
    return (
      <>
        <title>{`Run ${shortId} · TestGrid`}</title>
        <h1 className="text-title">Run {shortId}</h1>
        {run.isPending ? <LoadingState label="Loading run…" /> : null}
        {run.error ? (
          <ErrorState
            error={run.error}
            action={
              <Link to="/runs" className={secondaryButton}>
                Back to runs
              </Link>
            }
          />
        ) : null}
      </>
    );
  }

  const terminal = isTerminal(data.status);
  // A failed refresh of an unfinished run means what is shown may be out of date: say so, and
  // stop animating RUNNING so it doesn't look live.
  const refreshFailed = run.isRefetchError;
  const live = !terminal && !refreshFailed && mode !== 'connecting';
  const { columns, rows } = buildMatrix(data, results.data, suite.data?.cases);
  const openTarget = open ? data.targets.find((t) => t.id === open.targetId) : undefined;
  const openAttempt = open ? latestAttempt(results.data, open.targetId) : null;
  const openResult = openAttempt?.caseResults.find((r) => r.caseKey === open?.caseKey);
  const closeDrawer = () => {
    setOpen(null);
    opener.current?.focus();
  };

  return (
    <>
      <title>{`Run ${shortId} · ${data.status} · TestGrid`}</title>
      {refreshFailed ? (
        <p
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-card border border-warning-rim bg-warning-tint px-3 py-2 text-body"
        >
          <span>
            Could not refresh this run. What you see was loaded at{' '}
            <time dateTime={new Date(run.dataUpdatedAt).toISOString()}>
              {formatAbsolute(new Date(run.dataUpdatedAt).toISOString())}
            </time>
            .
          </span>
          <button type="button" className={secondaryButton} onClick={() => void run.refetch()}>
            Try again
          </button>
        </p>
      ) : null}
      <RunHeader
        run={data}
        title={suite.data?.suite.displayName ?? data.suiteKey}
        tally={tally(data, results.data)}
        live={live}
        liveNote={<LiveNote mode={mode} />}
      />
      <QualityPanel run={data} />
      {results.error && !results.data ? <ErrorState error={results.error} /> : null}
      <BrowserMatrix
        columns={columns}
        rows={rows}
        live={live}
        casesLoading={suite.isPending}
        onOpenCase={(targetId, caseKey, button) => {
          opener.current = button;
          setOpen({ targetId, caseKey });
        }}
      />
      <ShardView run={data} live={live} />
      <AttemptsList targets={data.targets} results={results.data} live={live} />
      {hasCloud ? (
        <ExternalSessions
          data={cloudSessions.data}
          loading={cloudSessions.isPending}
          error={cloudSessions.error}
        />
      ) : null}
      <Timeline timeline={timeline.data} loading={timeline.isPending} error={timeline.error} />
      <CaseTable targets={data.targets} results={results.data} cases={suite.data?.cases} />
      {openTarget && openAttempt && openResult ? (
        <CaseDrawer
          value={{
            suiteKey: data.suiteKey,
            target: openTarget,
            attempt: openAttempt,
            result: openResult,
          }}
          onClose={closeDrawer}
        />
      ) : null}
    </>
  );
}

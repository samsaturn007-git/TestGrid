import { IconArrowRight, IconChevronRight } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import {
  OVERVIEW_REFRESH_MS,
  useCurrentProject,
  useRecentRuns,
  useRunCounts,
  useWorkers,
} from '../api/queries.ts';
import type { RunCounts, RunSummary } from '../api/types.ts';
import { primaryButton } from '../components/buttons.ts';
import { CapacityMeter, WorkerStateCounts } from '../components/Capacity.tsx';
import { RefreshNotice } from '../components/RefreshNotice.tsx';
import { ErrorState, LoadingState } from '../components/States.tsx';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { resolveStatus, type StatusRole } from '../components/status.ts';
import { formatAbsolute, formatAgo, formatDuration, useNow } from '../lib/time.ts';
import { useNewRun } from '../runs/newRunContext.ts';
import { Page } from './Page.tsx';
import { isDemo } from '../demo/mode.ts';

/**
 * `/` (PRD-05 FR-2): run status counts for the last 24 h, recent runs, workers online. Every
 * number is one the API returned; a part that fails says so instead of showing a zero.
 */
export function OverviewPage() {
  const { project } = useCurrentProject();
  const counts = useRunCounts(project?.id);
  const recent = useRecentRuns(8);
  const workers = useWorkers(OVERVIEW_REFRESH_MS);
  const now = useNow();
  const refreshFailed = counts.isRefetchError || recent.isRefetchError || workers.isRefetchError;
  const updatedAt = Math.min(
    ...[counts.dataUpdatedAt, recent.dataUpdatedAt, workers.dataUpdatedAt].filter((t) => t > 0),
  );

  return (
    <Page
      title="Overview"
      description={
        counts.data ? (
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              Last {counts.data.hours} h · since{' '}
              <time dateTime={counts.data.from}>{formatAbsolute(counts.data.from)}</time> ·{' '}
              {counts.data.total} {counts.data.total === 1 ? 'run' : 'runs'}
            </span>
            {!refreshFailed && Number.isFinite(updatedAt) ? (
              <RefreshNotice updatedAt={updatedAt} failed={false} onRetry={() => undefined} />
            ) : null}
          </span>
        ) : undefined
      }
    >
      {refreshFailed && Number.isFinite(updatedAt) ? (
        <RefreshNotice
          updatedAt={updatedAt}
          failed
          onRetry={() => {
            void counts.refetch();
            void recent.refetch();
            void workers.refetch();
          }}
        />
      ) : null}

      {counts.data && counts.data.total > 0 ? <Health counts={counts.data} /> : null}

      <section aria-labelledby="counts-h" className="flex flex-col gap-3">
        <h2
          id="counts-h"
          className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-text-muted"
        >
          Run status · last 24 h
        </h2>
        {counts.isPending ? <LoadingState label="Loading run counts…" /> : null}
        {counts.error && !counts.data ? <ErrorState error={counts.error} /> : null}
        {counts.data ? (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
            {counts.data.items.map(({ status, count }) => (
              <li
                key={status}
                aria-label={`${count} ${status} ${count === 1 ? 'run' : 'runs'} in the last ${counts.data.hours} hours`}
                className={[
                  'relative flex flex-col gap-4 overflow-hidden rounded-panel border p-4 transition-colors duration-150',
                  count === 0
                    ? 'border-hairline-soft bg-transparent'
                    : 'border-hairline bg-surface shadow-card hover:border-hairline-strong',
                ].join(' ')}
              >
                {count > 0 ? (
                  <span
                    aria-hidden="true"
                    className={`absolute inset-x-0 top-0 h-[2px] ${ROLE_BAR[resolveStatus('run', status).role]}`}
                  />
                ) : null}
                <StatusBadge kind="run" status={status} animate={false} />
                <span
                  className={`font-mono text-[32px] font-semibold leading-none tracking-[-0.02em] ${count === 0 ? 'text-text-muted' : ''}`}
                >
                  {count}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(320px,1fr)]">
        <Panel id="recent-h" title="Recent runs" link={{ to: '/runs', label: 'All runs' }}>
          {recent.isPending ? <LoadingState label="Loading recent runs…" /> : null}
          {recent.error && !recent.data ? <ErrorState error={recent.error} /> : null}
          {recent.data && recent.data.items.length === 0 ? <NoRunsYet /> : null}
          {recent.data && recent.data.items.length > 0 ? (
            <ul aria-labelledby="recent-h" className="flex flex-col">
              {recent.data.items.map((run) => (
                <RecentRun key={run.id} run={run} now={now} />
              ))}
            </ul>
          ) : null}
        </Panel>

        <Panel id="workers-h" title="Workers" link={{ to: '/workers', label: 'Open workers' }}>
          {workers.isPending ? <LoadingState label="Loading workers…" /> : null}
          {workers.error && !workers.data ? <ErrorState error={workers.error} /> : null}
          {workers.data ? (
            <div className="flex flex-col gap-4">
              <div className="flex flex-col gap-2">
                <span className="font-mono text-[11px] font-medium uppercase tracking-[0.08em] text-text-muted">
                  Active sessions / cap
                </span>
                <span className="font-mono text-[28px] font-semibold leading-none">
                  {workers.data.activeSessions}{' '}
                  <span className="font-normal text-text-muted">
                    / {workers.data.globalMaxSessions}
                  </span>
                </span>
                <CapacityMeter workers={workers.data} />
                <span className="text-body-sm text-text-muted">
                  {workers.data.dispatchedUnclaimed} dispatched, not yet claimed
                </span>
              </div>
              <WorkerStateCounts workers={workers.data} />
              {workers.data.items.every((w) => w.state === 'LOST') ? (
                <p className="text-body-sm text-text-muted">
                  No worker is online. Queued targets wait until one registers.
                </p>
              ) : null}
            </div>
          ) : null}
        </Panel>
      </div>
    </Page>
  );
}

function Panel({
  id,
  title,
  link,
  children,
}: {
  id: string;
  title: string;
  link: { to: string; label: string };
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col overflow-hidden rounded-panel border border-hairline bg-surface shadow-card"
    >
      <div className="flex items-center justify-between gap-3 border-b border-hairline-soft px-5 py-3.5">
        <h2 id={id} className="text-heading">
          {title}
        </h2>
        <Link
          to={link.to}
          className="group inline-flex items-center gap-1 text-body-sm font-medium no-underline hover:underline"
        >
          {link.label}
          <IconArrowRight
            size={14}
            stroke={2}
            aria-hidden="true"
            className="transition-transform duration-150 group-hover:translate-x-0.5"
          />
        </Link>
      </div>
      <div className="p-5">{children}</div>
    </section>
  );
}

function NoRunsYet() {
  const { openNewRun } = useNewRun();
  return (
    <div className="flex flex-col items-start gap-3 text-body text-text-secondary">
      <span>No runs yet. Runs appear here as soon as one is created.</span>
      {isDemo() ? null : (
        <button
          type="button"
          className={primaryButton}
          aria-haspopup="dialog"
          onClick={() => openNewRun()}
        >
          Start a run
        </button>
      )}
    </div>
  );
}

function RecentRun({ run, now }: { run: RunSummary; now: number }) {
  const source = [run.source?.branch, run.source?.commitSha?.slice(0, 7)]
    .filter(Boolean)
    .join(' · ');
  return (
    <li className="group relative -mx-2 grid grid-cols-[110px_minmax(0,1fr)_auto_auto_16px] items-center gap-3 rounded-card px-2 py-2.5 transition-colors duration-150 hover:bg-raised">
      <StatusBadge kind="run" status={run.status} size="dense" />
      <span className="flex min-w-0 flex-col">
        <Link
          to={`/runs/${run.id}`}
          className="truncate font-mono text-mono text-text no-underline after:absolute after:inset-0 after:content-[''] hover:underline"
        >
          {run.suiteKey} <span className="text-text-muted">#{run.id.slice(0, 8)}</span>
        </Link>
        <span className="truncate text-body-sm text-text-muted">
          {run.trigger}
          {source ? ` · ${source}` : ''}
          {run.fixture ? ` · ${run.fixture.mode}` : ''}
        </span>
      </span>
      <time
        dateTime={run.queuedAt}
        title={formatAbsolute(run.queuedAt)}
        className="text-body-sm whitespace-nowrap text-text-muted"
      >
        {formatAgo(run.queuedAt, now)}
      </time>
      <span className="w-20 text-right font-mono text-mono-sm whitespace-nowrap">
        {run.startedAt && run.finishedAt
          ? formatDuration(Date.parse(run.finishedAt) - Date.parse(run.startedAt))
          : '—'}
      </span>
      <IconChevronRight
        size={16}
        aria-hidden="true"
        className="text-text-muted opacity-0 transition-[opacity,transform] duration-150 group-hover:translate-x-0.5 group-hover:opacity-100"
      />
    </li>
  );
}

// Literal class names, so Tailwind's scanner generates every one of them.
const ROLE_BAR: Record<StatusRole, string> = {
  neutral: 'bg-neutral',
  info: 'bg-info',
  success: 'bg-success',
  danger: 'bg-danger',
  warning: 'bg-warning',
  infra: 'bg-infra',
  abandoned: 'bg-abandoned',
  flaky: 'bg-flaky',
};

const IN_FLIGHT = new Set(['QUEUED', 'RUNNING']);

/**
 * The window at a glance: pass rate over finished runs and one bar split by status. Both come
 * straight from the counts the API returned, so they can never disagree with the tiles below.
 */
function Health({ counts }: { counts: RunCounts }) {
  const finished = counts.items.filter((i) => !IN_FLIGHT.has(i.status));
  const finishedTotal = finished.reduce((sum, i) => sum + i.count, 0);
  const passed = counts.items.find((i) => i.status === 'PASSED')?.count ?? 0;
  const inFlight = counts.total - finishedTotal;
  const rate = finishedTotal > 0 ? Math.round((passed / finishedTotal) * 1000) / 10 : null;
  const segments = counts.items.filter((i) => i.count > 0);
  const summary = segments.map((i) => `${i.count} ${i.status}`).join(', ');

  return (
    <section
      aria-labelledby="health-h"
      className="grid gap-6 rounded-panel border border-hairline bg-surface p-5 shadow-card md:grid-cols-[minmax(200px,auto)_minmax(0,1fr)] md:items-center md:gap-10"
    >
      <h2 id="health-h" className="sr-only">
        Health · last {counts.hours} h
      </h2>
      <div className="flex flex-col gap-1">
        <span className="text-body-sm text-text-muted">Pass rate</span>
        <span className="flex items-baseline gap-1 font-mono text-[44px] font-semibold leading-none tracking-[-0.03em]">
          {rate === null ? '—' : rate}
          {rate === null ? null : <span className="text-[22px] text-text-muted">%</span>}
        </span>
        <span className="text-body-sm text-text-muted">
          {passed} of {finishedTotal} finished {finishedTotal === 1 ? 'run' : 'runs'} passed
          {inFlight > 0 ? `, ${inFlight} in flight` : ''}
        </span>
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <div
          role="img"
          aria-label={`Runs by status in the last ${counts.hours} hours: ${summary}`}
          className="flex h-3 w-full gap-[3px] overflow-hidden rounded-full"
        >
          {segments.map((i) => (
            <span
              key={i.status}
              className={`h-full origin-left animate-[tg-grow_700ms_var(--tg-ease-spring)_both] first:rounded-l-full last:rounded-r-full ${ROLE_BAR[resolveStatus('run', i.status).role]}`}
              style={{ flexGrow: i.count, flexBasis: 0 }}
            />
          ))}
        </div>
        <ul aria-hidden="true" className="flex flex-wrap gap-x-5 gap-y-1.5">
          {segments.map((i) => (
            <li key={i.status} className="flex items-center gap-2 text-body-sm text-text-secondary">
              <span
                className={`size-2 rounded-full ${ROLE_BAR[resolveStatus('run', i.status).role]}`}
              />
              <span className="font-mono text-mono-sm">{i.status}</span>
              <span className="font-mono text-mono-sm text-text-muted">
                {Math.round((i.count / counts.total) * 100)}%
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

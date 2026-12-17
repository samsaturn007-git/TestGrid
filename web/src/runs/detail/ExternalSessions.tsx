import type { ExternalSession, RunExternalSessions } from '../../api/types.ts';
import { CloudBadge } from '../../components/Target.tsx';
import { ErrorState, LoadingState } from '../../components/States.tsx';
import { StatusBadge } from '../../components/StatusBadge.tsx';
import { formatAbsolute, formatClock } from '../../lib/time.ts';

/**
 * PRD-09 FR-8, AC-3: the BrowserStack sessions each cloud attempt ran on. BrowserStack's own
 * status is shown as it said it; the badge is what the session means for the target (contracts
 * §2.5). A dashboard link appears only once the API verified the session is in this run's build.
 */
export function ExternalSessions({
  data,
  loading,
  error,
}: {
  data: RunExternalSessions | undefined;
  loading: boolean;
  error: unknown;
}) {
  return (
    <section aria-labelledby="cloud-sessions-h" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="cloud-sessions-h" className="flex items-center gap-2 text-heading">
          Cloud sessions <CloudBadge />
        </h2>
        <span className="text-body-sm text-text-muted">
          BrowserStack&apos;s status is read after each attempt ends; the badge comes from
          TestGrid&apos;s own results.
        </span>
      </div>
      {error && !data ? <ErrorState error={error} /> : null}
      {loading && !data ? <LoadingState label="Loading cloud sessions…" /> : null}
      {data && data.sessions.length === 0 ? (
        <p className="text-body-sm text-text-muted">
          No BrowserStack session recorded yet. A session appears once a cloud attempt starts its
          browser.
        </p>
      ) : null}
      {data && data.sessions.length > 0 ? (
        <div className="overflow-x-auto rounded-panel border border-hairline bg-surface shadow-card">
          <table className="w-full border-collapse text-left text-body-sm">
            <caption className="sr-only">BrowserStack sessions by target and attempt</caption>
            <thead className="bg-canvas">
              <tr className="border-b border-hairline font-mono text-[11px] uppercase tracking-[0.06em] text-text-muted">
                <th scope="col" className="py-2.5 pl-4 pr-3 font-medium">
                  Profile
                </th>
                <th scope="col" className="py-2.5 pr-3 font-medium">
                  Attempt
                </th>
                <th scope="col" className="py-2.5 pr-3 font-medium">
                  Session
                </th>
                <th scope="col" className="py-2.5 pr-3 font-medium">
                  BrowserStack says
                </th>
                <th scope="col" className="py-2.5 pr-3 font-medium">
                  Result
                </th>
                <th scope="col" className="py-2.5 pr-4 font-medium">
                  Dashboard
                </th>
              </tr>
            </thead>
            <tbody>
              {data.sessions.map((session) => (
                <SessionRow key={session.id} session={session} />
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function SessionRow({ session }: { session: ExternalSession }) {
  return (
    <tr className="border-b border-hairline-soft last:border-b-0">
      <th scope="row" className="py-2 pl-4 pr-3 text-left font-mono font-normal">
        {session.profileKey ?? session.targetKey}
      </th>
      <td className="py-2 pr-3 font-mono">#{session.attemptNo}</td>
      <td className="py-2 pr-3 font-mono">
        <span title={`build ${session.buildId}, session ${session.sessionId}`}>
          {session.sessionId.slice(0, 12)}
        </span>
      </td>
      <td className="py-2 pr-3">
        <RemoteStatus session={session} />
      </td>
      <td className="py-2 pr-3">
        <StatusBadge kind="target" status={session.status} size="dense" animate={false} />
      </td>
      <td className="py-2 pr-4">
        {session.verified && session.dashboardUrl ? (
          <a href={session.dashboardUrl} target="_blank" rel="noopener noreferrer">
            Open in BrowserStack
            <span className="sr-only">
              {' '}
              (session {session.sessionId.slice(0, 12)}, opens in a new tab)
            </span>
          </a>
        ) : (
          <span className="text-text-muted">
            {session.fetchedAt === null ? 'after the session is read' : 'not verified'}
          </span>
        )}
      </td>
    </tr>
  );
}

function RemoteStatus({ session }: { session: ExternalSession }) {
  if (session.remoteStatus === null) {
    return (
      <span className="text-text-muted">
        {session.fetchedAt === null ? 'not read yet' : 'unknown to BrowserStack'}
      </span>
    );
  }
  return (
    <span className="flex flex-col">
      <span className="font-mono">{session.remoteStatus}</span>
      {session.fetchedAt ? (
        <span className="text-text-muted">
          read{' '}
          <time dateTime={session.fetchedAt} title={formatAbsolute(session.fetchedAt)}>
            {formatClock(session.fetchedAt)}
          </time>
        </span>
      ) : null}
    </span>
  );
}

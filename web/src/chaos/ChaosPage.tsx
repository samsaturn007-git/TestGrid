import { Link, useParams } from 'react-router';
import { useCapabilities, useChaosReport, useChaosReports } from '../api/queries.ts';
import type { ChaosDrillSummary, ChaosIteration, ChaosReport } from '../api/types.ts';
import { EmptyState, ErrorState, LoadingState } from '../components/States.tsx';
import { formatAbsolute, formatDuration } from '../lib/time.ts';
import { Page } from '../pages/Page.tsx';

// PRD-10 FR-6: the chaos lab's reports, as `make chaos` wrote them (N47). `/chaos` lists them;
// `/chaos/:reportId` shows one: the scoreboard, its failures with causes, the environment and every
// iteration, each linking to the drill's runs (whose timelines show the fault markers).

const seconds = (ms: number | null | undefined) =>
  ms === null || ms === undefined ? '–' : formatDuration(ms);

function Off() {
  return (
    <EmptyState title="Chaos reports are not available here">
      They are served only on a local stack with chaos enabled (
      <code className="font-mono">TESTGRID_PROFILE=local</code> and{' '}
      <code className="font-mono">TESTGRID_CHAOS=enabled</code>), which{' '}
      <code className="font-mono">make chaos</code> sets up.
    </EmptyState>
  );
}

/** `/chaos` */
export function ChaosPage() {
  const capabilities = useCapabilities();
  const enabled = capabilities.data?.chaos === true;
  const reports = useChaosReports(enabled);
  return (
    <Page
      title="Chaos"
      description="Fault drills against the local stack, each checked against the invariants I1–I9 before and after."
    >
      {capabilities.isPending ? <LoadingState label="Loading…" /> : null}
      {capabilities.error ? <ErrorState error={capabilities.error} /> : null}
      {capabilities.data && !enabled ? <Off /> : null}
      {enabled && reports.isPending ? <LoadingState label="Loading chaos reports…" /> : null}
      {reports.error ? <ErrorState error={reports.error} /> : null}
      {reports.data && reports.data.items.length === 0 ? (
        <EmptyState title="No chaos report yet">
          Run <code className="font-mono">make chaos DRILL=all REPEAT=10</code>; its report appears
          here.
        </EmptyState>
      ) : null}
      {reports.data && reports.data.items.length > 0 ? (
        <div className="overflow-x-auto rounded-panel border border-hairline bg-surface shadow-card">
          <table className="w-full border-collapse text-left text-body">
            <caption className="sr-only">Chaos reports, newest first</caption>
            <thead className="bg-canvas">
              <tr className="border-b border-hairline font-mono text-[11px] uppercase tracking-[0.06em] text-text-muted">
                <th scope="col" className="py-2.5 pl-4 pr-3 font-medium">
                  Report
                </th>
                <th scope="col" className="py-2.5 pr-3 font-medium">
                  Command
                </th>
                <th scope="col" className="py-2.5 pr-3 font-medium">
                  Started
                </th>
                <th scope="col" className="py-2.5 pr-4 font-medium">
                  Passed
                </th>
              </tr>
            </thead>
            <tbody>
              {reports.data.items.map((r) => (
                <tr key={r.id} className="border-b border-hairline-soft last:border-b-0">
                  <th scope="row" className="py-2 pl-4 pr-3 text-left font-normal">
                    <Link to={`/chaos/${r.id}`} className="font-mono">
                      {r.id}
                    </Link>
                  </th>
                  <td className="py-2 pr-3 font-mono text-mono-sm">{r.command}</td>
                  <td className="py-2 pr-3">
                    <time dateTime={r.startedAt}>{formatAbsolute(r.startedAt)}</time>
                  </td>
                  <td className="py-2 pr-4 font-mono">
                    {r.passed}/{r.iterations}
                    <span className="text-text-muted"> · {r.drills} drills</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Page>
  );
}

/** `/chaos/:reportId` */
export function ChaosReportPage() {
  const { reportId = '' } = useParams();
  const capabilities = useCapabilities();
  const enabled = capabilities.data?.chaos === true;
  const report = useChaosReport(reportId, enabled);
  return (
    <Page
      title={`Chaos report ${reportId}`}
      description={
        report.data ? (
          <span>
            <code className="font-mono">{report.data.command}</code> · from{' '}
            <time dateTime={report.data.startedAt}>{formatAbsolute(report.data.startedAt)}</time> to{' '}
            <time dateTime={report.data.finishedAt}>{formatAbsolute(report.data.finishedAt)}</time>
          </span>
        ) : undefined
      }
    >
      <Link to="/chaos" className="text-body-sm">
        All chaos reports
      </Link>
      {capabilities.data && !enabled ? <Off /> : null}
      {enabled && report.isPending ? <LoadingState label="Loading the report…" /> : null}
      {report.error ? <ErrorState error={report.error} /> : null}
      {report.data ? <ReportBody report={report.data} /> : null}
    </Page>
  );
}

function invariantText(d: ChaosDrillSummary): string {
  const failed = Object.entries(d.violations);
  return failed.length === 0
    ? 'all held'
    : failed.map(([inv, n]) => `${inv} failed ×${n}`).join(', ');
}

function ReportBody({ report }: { report: ChaosReport }) {
  const failures = report.drills.flatMap((d) => d.failures.map((f) => ({ drill: d.drill, ...f })));
  return (
    <>
      <section aria-labelledby="scoreboard-h" className="flex flex-col gap-3">
        <h2 id="scoreboard-h" className="text-heading">
          Scoreboard
        </h2>
        <div className="overflow-x-auto rounded-panel border border-hairline bg-surface shadow-card">
          <table className="w-full border-collapse text-left text-body">
            <caption className="sr-only">Passes, invariants and recovery time per drill</caption>
            <thead className="bg-canvas">
              <tr className="border-b border-hairline font-mono text-[11px] uppercase tracking-[0.06em] text-text-muted">
                <th scope="col" className="py-2.5 pl-4 pr-3 font-medium">
                  Drill
                </th>
                <th scope="col" className="py-2.5 pr-3 font-medium">
                  Passed
                </th>
                <th scope="col" className="py-2.5 pr-3 font-medium">
                  Invariants after
                </th>
                <th scope="col" className="py-2.5 pr-3 font-medium">
                  Same every repeat
                </th>
                <th scope="col" className="py-2.5 pr-3 font-medium">
                  Recovery median
                </th>
                <th scope="col" className="py-2.5 pr-4 font-medium">
                  Recovery max
                </th>
              </tr>
            </thead>
            <tbody>
              {report.drills.map((d) => {
                const allPassed = d.passed === d.iterations;
                return (
                  <tr key={d.drill} className="border-b border-hairline-soft last:border-b-0">
                    <th scope="row" className="py-2 pl-4 pr-3 text-left font-mono font-normal">
                      {d.drill}
                    </th>
                    <td
                      className={`py-2 pr-3 font-mono ${allPassed ? '' : 'font-semibold text-danger'}`}
                    >
                      {d.passed}/{d.iterations}
                    </td>
                    <td
                      className={`py-2 pr-3 ${Object.keys(d.violations).length ? 'text-danger' : ''}`}
                    >
                      {invariantText(d)}
                    </td>
                    <td className="py-2 pr-3">{d.consistent ? 'yes' : 'no'}</td>
                    <td className="py-2 pr-3 font-mono">{seconds(d.recoveryMedianMs)}</td>
                    <td className="py-2 pr-4 font-mono">{seconds(d.recoveryMaxMs)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-body-sm text-text-muted">
          Recovery runs from the fault's <code className="font-mono">FAULT_INJECTED</code> marker to
          the run finishing, both on the database clock.
        </p>
      </section>

      <section aria-labelledby="failures-h" className="flex flex-col gap-2">
        <h2 id="failures-h" className="text-heading">
          Failures
        </h2>
        {failures.length === 0 ? (
          <p className="text-body text-text-secondary">None: every iteration passed.</p>
        ) : (
          <ul className="flex list-disc flex-col gap-1 pl-5 text-body">
            {failures.map((f) => (
              <li key={`${f.drill}-${f.iteration}`}>
                <span className="font-mono">
                  {f.drill} #{f.iteration}
                </span>
                : {f.cause}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="iterations-h" className="flex flex-col gap-3">
        <h2 id="iterations-h" className="text-heading">
          Iterations
        </h2>
        {report.drills.map((d) => (
          <Iterations
            key={d.drill}
            drill={d.drill}
            iterations={report.iterations.filter((i) => i.drill === d.drill)}
          />
        ))}
      </section>

      <section aria-labelledby="environment-h" className="flex flex-col gap-2">
        <h2 id="environment-h" className="text-heading">
          Environment
        </h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-body">
          {Object.entries(report.environment).map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-text-muted">{k}</dt>
              <dd className="font-mono text-mono-sm">{v}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}

function Iterations({ drill, iterations }: { drill: string; iterations: ChaosIteration[] }) {
  return (
    <details className="rounded-panel border border-hairline bg-surface shadow-card">
      <summary className="cursor-pointer px-4 py-2.5 font-mono text-mono">
        {drill}{' '}
        <span className="font-sans text-body-sm text-text-muted">
          · {iterations.filter((i) => i.ok).length}/{iterations.length} passed
        </span>
      </summary>
      <ol className="flex flex-col border-t border-hairline-soft">
        {iterations.map((it) => {
          const failedChecks = it.checks.filter((c) => !c.ok);
          const failedInvariants = it.invariants.filter((i) => !i.ok);
          return (
            <li
              key={it.iteration}
              className="flex flex-col gap-1 border-b border-hairline-soft px-4 py-2 last:border-b-0"
            >
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body">
                <span className="font-mono">#{it.iteration}</span>
                <span className={it.ok ? 'text-success' : 'font-semibold text-danger'}>
                  {it.ok ? 'passed' : 'failed'}
                </span>
                <span className="text-text-muted">{it.seconds} s</span>
                {it.runs.map((r) => (
                  <Link key={r.runId} to={`/runs/${r.runId}`} className="font-mono text-mono-sm">
                    run {r.runId.slice(0, 8)}
                    <span className="text-text-muted"> · recovered in {seconds(r.recoveryMs)}</span>
                  </Link>
                ))}
              </span>
              {it.error ? <span className="text-body-sm text-danger">{it.error}</span> : null}
              {failedChecks.map((c) => (
                <span key={c.name} className="text-body-sm text-danger">
                  ✗ {c.name}: {c.detail}
                </span>
              ))}
              {failedInvariants.map((i) => (
                <span key={i.invariant} className="text-body-sm text-danger">
                  ✗ {i.invariant} {i.title}: {i.violations} violating rows
                </span>
              ))}
              {it.ok ? (
                <span className="text-body-sm text-text-muted">
                  {it.checks.length} checks passed; invariants I1–I9 held after it
                </span>
              ) : null}
            </li>
          );
        })}
      </ol>
    </details>
  );
}

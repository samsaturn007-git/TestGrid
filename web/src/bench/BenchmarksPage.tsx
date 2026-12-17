import { useId, useMemo, useState } from 'react';
import runsCsv from '../../../bench/results/2026-12-09/runs.csv?raw';
import { Page } from '../pages/Page.tsx';
import {
  loadRows,
  panels,
  ticks,
  type Comparison,
  type Metric,
  type Panel,
} from './benchmarkData.ts';

// PRD-11 FR-8: a small benchmark comparison rendered from the committed CSV. The numbers are
// computed here, in the browser, from the raw rows, with the same rules as bench/analyze.py.

export const BENCH_SOURCE = 'bench/results/2026-12-09/runs.csv';

const MIX_ORDER = ['uniform', 'heavy-tailed', 'all-equal'];
const MIX_TEXT: Record<string, string> = {
  uniform: '3 runs of each duration class (S 1 s, M 4 s, L 12 s, XL 30 s)',
  'heavy-tailed': '7 S, 3 M, 1 L, 1 XL',
  'all-equal': '12 M: nothing for longest-first to reorder',
};

const METRICS: { metric: Metric; label: string }[] = [
  { metric: 'makespanMs', label: 'Makespan' },
  { metric: 'medianWaitMs', label: 'Median queue wait' },
];

export function BenchmarksPage({ csv = runsCsv }: { csv?: string }) {
  const rows = useMemo(() => loadRows(csv), [csv]);
  const [metric, setMetric] = useState<Metric>('makespanMs');
  const metricName = useId();
  const ordering = useMemo(
    () =>
      panels(
        rows.filter((r) => r.experiment === 'A'),
        metric,
      ),
    [rows, metric],
  );
  const sharding = useMemo(
    () =>
      panels(
        rows.filter((r) => r.experiment !== 'A'),
        'makespanMs',
      ),
    [rows],
  );
  const failures = rows.reduce((sum, r) => sum + r.failures, 0);

  return (
    <Page
      title="Benchmarks"
      description={
        <>
          Medians and interquartile ranges from the PRD-11 benchmark, computed in your browser from
          the committed raw CSV (<code className="font-mono text-mono-sm">{BENCH_SOURCE}</code>,{' '}
          {rows.length} executions, {failures} failed targets). Synthetic workload on one machine;
          the method, caveats and verdict are in{' '}
          <code className="font-mono text-mono-sm">docs/benchmarks/RESULTS.md</code>.
        </>
      }
    >
      <section aria-labelledby="ordering-h" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h2 id="ordering-h" className="text-heading">
              Ordering: FIFO vs LPT_AGING
            </h2>
            <p className="text-body-sm text-text-muted">
              12 runs queued together, 5 matched trials per cell. Δ is LPT_AGING − FIFO within each
              trial; negative is shorter.
            </p>
          </div>
          <fieldset className="flex items-center gap-1 rounded-chip border border-hairline p-0.5">
            <legend className="sr-only">Metric</legend>
            {METRICS.map((m) => (
              <label
                key={m.metric}
                className="cursor-pointer rounded-tag px-2.5 py-1 text-body-sm text-text-secondary has-[:checked]:bg-raised has-[:checked]:text-text has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-focus"
              >
                <input
                  type="radio"
                  name={metricName}
                  value={m.metric}
                  checked={metric === m.metric}
                  onChange={() => setMetric(m.metric)}
                  className="sr-only"
                />
                {m.label}
              </label>
            ))}
          </fieldset>
        </div>
        {MIX_ORDER.map((mix) => {
          const ofMix = ordering.filter((p) => p.mix === mix).sort((a, b) => a.cap - b.cap);
          if (ofMix.length === 0) return null;
          return (
            <DotPlotTable
              key={mix}
              title={mix}
              subtitle={MIX_TEXT[mix] ?? ''}
              panels={ofMix}
              metricLabel={METRICS.find((m) => m.metric === metric)?.label ?? ''}
            />
          );
        })}
      </section>

      <section aria-labelledby="sharding-h" className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <h2 id="sharding-h" className="text-heading">
            Sharding: none vs Playwright&apos;s split vs duration-balanced
          </h2>
          <p className="text-body-sm text-text-muted">
            One run of the suite at a cap of 3 sessions, 5 matched trials per strategy. Δ is within
            each trial; negative is shorter. Every shard starts at once, so queue wait is 0 here and
            only the makespan is shown.
          </p>
        </div>
        {sharding.map((panel) => (
          <DotPlotTable
            key={`${panel.experiment}|${panel.mix}`}
            title={panel.mix}
            subtitle={
              panel.dataLabel === 'observed'
                ? 'observed: the real catalog-regression suite'
                : 'synthetic: 15 cases, 6 S, 4 M, 3 L, 2 XL'
            }
            panels={[panel]}
            metricLabel="Makespan"
          />
        ))}
      </section>
    </Page>
  );
}

/** A table whose rows are cells; the plot column is a dot plot on one scale per table. */
function DotPlotTable({
  title,
  subtitle,
  panels: list,
  metricLabel,
}: {
  title: string;
  subtitle: string;
  panels: Panel[];
  metricLabel: string;
}) {
  const max = Math.max(...list.flatMap((p) => p.cells.map((c) => c.max)).filter(Number.isFinite));
  const axis = ticks(max / 1000).map((t) => t * 1000);
  const top = axis[axis.length - 1] ?? 1;
  const x = (ms: number) => `${(100 * ms) / top}%`;
  const showCap = list.length > 1;

  return (
    <div className="overflow-x-auto rounded-panel border border-hairline bg-surface shadow-card">
      <table className="w-full min-w-[880px] border-collapse text-left">
        <caption className="px-4 pt-3 text-left">
          <span className="font-mono text-mono font-medium">{title}</span>
          {' · '}
          <span className="text-body-sm text-text-muted">
            {subtitle} · {metricLabel.toLowerCase()} in seconds
          </span>
        </caption>
        <thead>
          <tr className="border-b border-hairline font-mono text-[11px] font-medium uppercase tracking-[0.06em] text-text-muted">
            {showCap ? (
              <th scope="col" className="py-2.5 pl-4 pr-3 font-medium">
                Cap
              </th>
            ) : null}
            <th scope="col" className={`py-2.5 pr-3 font-medium ${showCap ? '' : 'pl-4'}`}>
              Strategy
            </th>
            <th scope="col" className="w-[32%] min-w-48 py-2.5 pr-6 font-medium">
              <span className="sr-only">Plot of {metricLabel.toLowerCase()}</span>
              <span aria-hidden="true" className="relative block h-4">
                {axis.map((t) => (
                  <span
                    key={t}
                    className="absolute -translate-x-1/2 font-normal normal-case tracking-normal"
                    style={{ left: x(t) }}
                  >
                    {t / 1000}
                  </span>
                ))}
              </span>
            </th>
            <th scope="col" className="py-2.5 pr-3 text-right font-medium">
              Median
            </th>
            <th scope="col" className="py-2.5 pr-3 text-right font-medium">
              IQR
            </th>
            <th scope="col" className="py-2.5 pr-4 font-medium">
              Paired Δ
            </th>
          </tr>
        </thead>
        <tbody>
          {list.flatMap((panel) =>
            panel.cells.map((cell, i) => (
              <tr
                key={`${panel.cap}|${cell.strategy}`}
                className={`hover:bg-raised ${i === panel.cells.length - 1 ? 'border-b border-hairline' : ''} last:border-b-0`}
              >
                {showCap ? (
                  i === 0 ? (
                    <th
                      scope="rowgroup"
                      rowSpan={panel.cells.length}
                      className="py-2 pl-4 pr-3 align-top font-mono text-mono font-normal"
                    >
                      {panel.cap}
                    </th>
                  ) : null
                ) : null}
                <th
                  scope="row"
                  className={`whitespace-nowrap py-2 pr-3 text-left font-mono text-mono-sm font-normal ${showCap ? '' : 'pl-4'}`}
                >
                  {cell.strategy}
                </th>
                <td className="py-2 pr-6">
                  <span aria-hidden="true" className="relative block h-4">
                    {axis.map((t) => (
                      <span
                        key={t}
                        className="absolute inset-y-0 w-px bg-hairline-soft"
                        style={{ left: x(t) }}
                      />
                    ))}
                    {/* min … max */}
                    <span
                      className="absolute top-1/2 h-px -translate-y-1/2 bg-hairline-strong"
                      style={{ left: x(cell.min), width: x(cell.max - cell.min) }}
                    />
                    {/* interquartile range */}
                    <span
                      className="absolute top-1/2 h-1.5 min-w-0.5 -translate-y-1/2 rounded-full bg-text-muted"
                      style={{ left: x(cell.q1), width: x(cell.q3 - cell.q1) }}
                    />
                    {/* median */}
                    <span
                      className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-text ring-2 ring-surface"
                      style={{ left: x(cell.median) }}
                    />
                  </span>
                </td>
                <td className="whitespace-nowrap py-2 pr-3 text-right font-mono text-mono-sm">
                  {seconds(cell.median)}
                </td>
                <td className="whitespace-nowrap py-2 pr-3 text-right font-mono text-mono-sm text-text-secondary">
                  {seconds(cell.q1)}–{seconds(cell.q3)}
                </td>
                <td className="py-2 pr-4 text-body-sm">
                  {cell.comparisons.length === 0 ? (
                    <span className="text-text-muted">baseline</span>
                  ) : (
                    <span className="flex flex-col gap-0.5">
                      {cell.comparisons.map((c) => (
                        <ComparisonText key={c.against} comparison={c} />
                      ))}
                    </span>
                  )}
                </td>
              </tr>
            )),
          )}
        </tbody>
      </table>
    </div>
  );
}

function ComparisonText({ comparison: { against, paired: p } }: { comparison: Comparison }) {
  const sign = p.medianDiff > 0 ? '+' : p.medianDiff < 0 ? '−' : '';
  // The same rule as analyze.py's "neutral or worse" list: no shorter median, or not shorter in
  // most trials.
  const verdict =
    p.slower === p.pairs && p.medianDiff > 0
      ? 'longer in every trial'
      : p.medianDiff >= 0 || p.faster <= p.pairs / 2
        ? 'neutral or worse'
        : null;
  return (
    <span className="whitespace-nowrap">
      <span className="font-mono text-mono-sm">
        {sign}
        {seconds(Math.abs(p.medianDiff))} s ({sign}
        {Math.abs(p.pct).toFixed(1)} %)
      </span>
      <span className="text-text-muted">
        {' '}
        vs {against}, {p.faster}/{p.pairs} shorter
      </span>
      {verdict ? <span className="font-semibold text-text-secondary"> · {verdict}</span> : null}
    </span>
  );
}

function seconds(ms: number): string {
  return (ms / 1000).toFixed(1);
}

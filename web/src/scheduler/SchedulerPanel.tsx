import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../api/client.ts';
import { useScheduler, useUpdateScheduler } from '../api/queries.ts';
import type { SchedulerPolicy, SchedulerView } from '../api/types.ts';
import { primaryButton } from '../components/buttons.ts';
import { ErrorState, LoadingState } from '../components/States.tsx';
import { formatAbsolute } from '../lib/time.ts';
import { isDemo } from '../demo/mode.ts';

// PRD-11 FR-8: the scheduler settings card. Every value is read from GET /scheduler; the form
// sends only an enum and two numbers (ADR-003), and the API decides whether it may change them
// (local profile only, contracts "Scheduler").

const POLICIES: { policy: SchedulerPolicy; label: string; description: string }[] = [
  {
    policy: 'FIFO',
    label: 'FIFO',
    description: 'Oldest queued target first.',
  },
  {
    policy: 'LPT_AGING',
    label: 'LPT_AGING',
    description:
      'Longest predicted target first, with aging: every millisecond waited adds the aging weight in milliseconds of priority.',
  },
];

const input =
  'h-[30px] w-24 rounded-chip border border-hairline-strong bg-canvas px-2 font-mono text-mono-sm text-text';

/**
 * How much head start protects a target under LPT_AGING. A target queued `headStartMs` later
 * overtakes an earlier one only if its prediction is longer by more than weight × head start
 * (ARCHITECTURE §3), so the head start "covers" that much predicted duration.
 */
export function coveredMs(agingWeight: number, headStartMs: number): number {
  return agingWeight * headStartMs;
}

export function SchedulerPanel() {
  const scheduler = useScheduler();
  return (
    <section
      aria-labelledby="scheduler-h"
      className="flex flex-col gap-4 rounded-panel border border-hairline bg-surface shadow-card p-4"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="scheduler-h" className="text-heading">
          Scheduler
        </h2>
        <Link to="/benchmarks" className="text-body-sm underline">
          What each policy did in the benchmark
        </Link>
      </div>
      {scheduler.isPending ? <LoadingState label="Loading the scheduler settings…" /> : null}
      {scheduler.error ? <ErrorState error={scheduler.error} /> : null}
      {scheduler.data ? <SchedulerSettings view={scheduler.data} /> : null}
    </section>
  );
}

function SchedulerSettings({ view }: { view: SchedulerView }) {
  const [applied, setApplied] = useState<number | null>(null);
  const current = POLICIES.find((p) => p.policy === view.policy);
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex flex-col gap-3">
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-body">
          <Fact term="Policy">
            <span className="font-mono text-mono font-medium">{view.policy}</span>
            <span className="block text-body-sm text-text-muted">{current?.description}</span>
          </Fact>
          <Fact term="Aging weight">
            <span className="font-mono text-mono">{view.agingWeight}</span>
            <span className="block text-body-sm text-text-muted">
              {view.policy === 'LPT_AGING'
                ? `A target queued 60 s earlier is overtaken only by one predicted more than ${formatSeconds(coveredMs(view.agingWeight, 60_000))} longer.`
                : 'Not used by FIFO.'}
            </span>
          </Fact>
          <Fact term="Global cap">
            <span className="font-mono text-mono">{view.globalMaxSessions}</span>
            <span className="text-body-sm text-text-muted"> sessions at once</span>
          </Fact>
          <Fact term="Retries, lease">
            <span className="font-mono text-mono">
              {view.maxAttempts} attempts · {view.leaseTtlSeconds} s lease
            </span>
          </Fact>
          <Fact term="Version">
            <span className="font-mono text-mono">{view.version}</span>
            <span className="text-body-sm text-text-muted">
              {' '}
              · updated{' '}
              <time dateTime={view.updatedAt} title={formatAbsolute(view.updatedAt)}>
                {formatAbsolute(view.updatedAt)}
              </time>
            </span>
          </Fact>
        </dl>
        {applied !== null && applied === view.version ? (
          <p role="status" className="text-body-sm text-success">
            Applied as version {applied}. The dispatcher&apos;s next tick uses it.
          </p>
        ) : null}
      </div>
      {isDemo() ? null : <SchedulerForm key={view.version} view={view} onApplied={setApplied} />}
    </div>
  );
}

function Fact({ term, children }: { term: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-body-sm text-text-secondary">{term}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}

function SchedulerForm({
  view,
  onApplied,
}: {
  view: SchedulerView;
  onApplied: (version: number) => void;
}) {
  const update = useUpdateScheduler();
  const [policy, setPolicy] = useState<SchedulerPolicy>(view.policy);
  const [agingWeight, setAgingWeight] = useState(view.agingWeight);
  const [cap, setCap] = useState(view.globalMaxSessions);
  const [reason, setReason] = useState('');
  const weightId = useId();
  const capId = useId();
  const reasonId = useId();
  const problem = update.error instanceof ApiError ? update.error.problem : null;

  const weightInvalid = Number.isNaN(agingWeight) || agingWeight < 0 || agingWeight > 1000;
  const lptWithoutAging = policy === 'LPT_AGING' && agingWeight === 0;
  const capInvalid = !Number.isInteger(cap) || cap < 1 || cap > 64;
  const unchanged =
    policy === view.policy && agingWeight === view.agingWeight && cap === view.globalMaxSessions;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    update.mutate(
      { policy, agingWeight, globalMaxSessions: cap, reason },
      { onSuccess: (saved) => onApplied(saved.version) },
    );
  };

  return (
    <form
      aria-labelledby="scheduler-edit"
      onSubmit={submit}
      className="flex flex-col gap-3 rounded-card border border-hairline p-4"
    >
      <h3 id="scheduler-edit" className="text-body font-semibold">
        Change the scheduler
      </h3>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-body-sm text-text-secondary">Policy</legend>
        {POLICIES.map((p) => (
          <label key={p.policy} className="flex items-start gap-2 text-body-sm">
            <input
              type="radio"
              name="policy"
              value={p.policy}
              checked={policy === p.policy}
              onChange={() => setPolicy(p.policy)}
              className="mt-0.5 size-4 accent-current"
            />
            <span>
              <span className="font-mono text-mono-sm">{p.label}</span>
              <span className="block text-text-muted">{p.description}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={weightId} className="text-body-sm">
          Aging weight <span className="text-text-muted">(0–1000)</span>
        </label>
        <input
          id={weightId}
          type="number"
          className={input}
          value={Number.isNaN(agingWeight) ? '' : agingWeight}
          min={0}
          max={1000}
          step={0.1}
          required
          aria-invalid={weightInvalid || lptWithoutAging}
          aria-describedby={lptWithoutAging ? `${weightId}-why` : undefined}
          onChange={(e) => setAgingWeight(e.target.valueAsNumber)}
        />
      </div>
      {lptWithoutAging ? (
        <p id={`${weightId}-why`} className="text-body-sm text-danger">
          LPT_AGING needs an aging weight above 0, or nothing bounds how long a short target waits.
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={capId} className="text-body-sm">
          Global cap <span className="text-text-muted">(1–64 sessions)</span>
        </label>
        <input
          id={capId}
          type="number"
          className={input}
          value={Number.isNaN(cap) ? '' : cap}
          min={1}
          max={64}
          step={1}
          required
          aria-invalid={capInvalid}
          onChange={(e) => setCap(e.target.valueAsNumber)}
        />
      </div>
      <label htmlFor={reasonId} className="text-body-sm text-text-secondary">
        Reason <span className="text-text-muted">required, kept in the audit log</span>
      </label>
      <textarea
        id={reasonId}
        required
        maxLength={500}
        rows={2}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        className="resize-none rounded-chip border border-hairline-strong bg-canvas p-2 text-body-sm text-text"
      />
      {problem ? (
        <p role="alert" className="text-body-sm text-danger">
          {problem.detail}
          {problem.errors?.map((e) => ` ${e.field}: ${e.message}.`).join('')}
        </p>
      ) : update.error ? (
        <p role="alert" className="text-body-sm text-danger">
          Could not change the scheduler. Try again.
        </p>
      ) : null}
      <p className="text-body-sm text-text-muted">
        Only the local profile accepts a change. Targets already running are not affected.
      </p>
      <button
        type="submit"
        className={`${primaryButton} self-start`}
        disabled={
          update.isPending ||
          unchanged ||
          reason.trim() === '' ||
          weightInvalid ||
          lptWithoutAging ||
          capInvalid
        }
        aria-busy={update.isPending}
      >
        Apply
      </button>
    </form>
  );
}

function formatSeconds(ms: number): string {
  const s = ms / 1000;
  return `${Number.isInteger(s) ? s : s.toFixed(1)} s`;
}

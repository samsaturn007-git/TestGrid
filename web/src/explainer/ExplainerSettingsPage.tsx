import { useId, useState, type FormEvent } from 'react';
import { Navigate, useParams } from 'react-router';
import { ApiError } from '../api/client.ts';
import {
  useCurrentProject,
  useExplainerSettings,
  useUpdateExplainerSettings,
} from '../api/queries.ts';
import type { ExplainerSettings } from '../api/types.ts';
import { primaryButton } from '../components/buttons.ts';
import { ErrorState, LoadingState } from '../components/States.tsx';
import { formatAbsolute } from '../lib/time.ts';
import { Page } from '../pages/Page.tsx';
import { isDemo } from '../demo/mode.ts';

// PRD-15 FR-1: consent and transparency. This page says exactly what the explainer sends and
// never sends, where it goes, what it can't change, and the daily caps; an admin turns it on or
// off for the project with a reason (audited). The dashboard's own token has no admin scope, so
// for it the API's 403 is shown as is, like the scheduler form (PRD-12).

const heading = 'font-mono text-[11px] font-medium uppercase tracking-[0.06em] text-text-muted';

export function ExplainerRedirect() {
  const { project, isPending, error } = useCurrentProject();
  if (project) return <Navigate replace to={`/projects/${project.id}/explainer`} />;
  return (
    <Page title="AI explainer">
      {isPending ? <LoadingState label="Loading projects…" /> : null}
      {error ? <ErrorState error={error} /> : null}
    </Page>
  );
}

function WhatIsSent({ s }: { s: ExplainerSettings }) {
  return (
    <section aria-labelledby="sent" className="flex flex-col gap-2">
      <h2 id="sent" className={heading}>
        What is sent, and where
      </h2>
      <div className="grid grid-cols-1 gap-4 text-body-sm md:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <h3 className="font-semibold">
            Sent, after redaction, at most {s.maxEvidenceBytes} bytes
          </h3>
          <ul className="list-disc pl-5 text-text-secondary">
            <li>
              The group’s normalised message and its counts (occurrences, attempts, runs, engines,
              retries, statuses).
            </li>
            <li>
              Up to 5 failures: run, case, engine, status and the error message (cut to 1,000
              characters).
            </li>
            <li>The last 40 lines of up to 2 attempt logs.</li>
          </ul>
        </div>
        <div className="flex flex-col gap-1.5">
          <h3 className="font-semibold">Never sent</h3>
          <ul className="list-disc pl-5 text-text-secondary">
            <li>Screenshots, traces or any other artifact bytes.</li>
            <li>Tokens, cookies, keys and other secrets: masked as [REDACTED] first.</li>
            <li>The rule’s label, so the suggestion is a second opinion.</li>
            <li>Anything outside this one failure group.</li>
          </ul>
        </div>
      </div>
      <p className="text-body-sm text-text-secondary">
        {s.provider === 'MOCK'
          ? 'Provider MOCK: an offline heuristic on this server. Nothing leaves it.'
          : s.provider === 'ANTHROPIC'
            ? `Provider ANTHROPIC: the evidence goes to Anthropic’s API (model ${s.model ?? ''}).`
            : 'No provider is configured on this server.'}{' '}
        Each request and what was sent are kept with the group, so a reviewer can see them.
      </p>
      <p className="text-body-sm text-text-secondary">
        An answer is a suggestion with citations. It never changes a test status, a failure category
        or a quality gate; answers that cite anything that wasn’t sent, or contain links, are
        discarded.
      </p>
    </section>
  );
}

function Toggle({ s, projectId }: { s: ExplainerSettings; projectId: string }) {
  const update = useUpdateExplainerSettings(projectId);
  const [reason, setReason] = useState('');
  const [saved, setSaved] = useState(false);
  const reasonId = useId();
  const error = update.error instanceof ApiError ? update.error : null;
  const next = !s.enabled;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSaved(false);
    update.mutate(
      { enabled: next, reason },
      {
        onSuccess: () => {
          setSaved(true);
          setReason('');
        },
      },
    );
  };

  return (
    <form
      aria-labelledby="consent"
      onSubmit={submit}
      className="flex max-w-xl flex-col gap-2.5 rounded-card border border-hairline bg-surface p-4"
    >
      <h2 id="consent" className="text-body font-semibold">
        {next ? 'Turn the explainer on for this project' : 'Turn the explainer off'}
      </h2>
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
      {error ? (
        <p role="alert" className="text-body-sm text-danger">
          {error.status === 403 ? 'Only a token with the admin scope can change this. ' : ''}
          {error.problem?.detail}
        </p>
      ) : null}
      {saved ? (
        <p role="status" className="text-body-sm text-success">
          Saved: the explainer is {s.enabled ? 'on' : 'off'} for this project.
        </p>
      ) : null}
      <button
        type="submit"
        className={`${primaryButton} self-start`}
        disabled={update.isPending || reason.trim() === '' || (next && !s.available)}
        aria-busy={update.isPending}
      >
        {next ? 'Enable explainer' : 'Disable explainer'}
      </button>
    </form>
  );
}

export function ExplainerSettingsPage() {
  const { projectId = '' } = useParams();
  const settings = useExplainerSettings(projectId);
  const s = settings.data;
  return (
    <Page
      title="AI explainer"
      description="An optional, opt-in suggestion for a failure group. Off until an admin enables it."
    >
      {settings.isPending ? <LoadingState label="Loading explainer settings…" /> : null}
      {settings.error ? <ErrorState error={settings.error} /> : null}
      {s ? (
        <>
          <section aria-label="Status" className="flex flex-col gap-1 text-body">
            <p>
              <span className="font-semibold">{s.enabled ? 'On' : 'Off'}</span> for this project
              {s.updatedBy && s.updatedAt
                ? ` · last changed by ${s.updatedBy} on ${formatAbsolute(s.updatedAt)}`
                : ' · never changed'}
              .
            </p>
            <p className="text-body-sm text-text-secondary">
              {s.available
                ? `Provider ${s.provider} · model ${s.model}.`
                : `Not available on this server: ${s.unavailableReason}.`}{' '}
              Today (UTC): {s.requestsToday} of {s.dailyRequestCap} requests, estimated $
              {s.estimatedCostTodayUsd.toFixed(4)} of ${s.dailyCostCapUsd.toFixed(2)}.
            </p>
          </section>
          <WhatIsSent s={s} />
          {isDemo() ? null : <Toggle s={s} projectId={projectId} />}
        </>
      ) : null}
    </Page>
  );
}

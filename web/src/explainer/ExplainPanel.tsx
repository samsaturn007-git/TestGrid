import { Link } from 'react-router';
import { ApiError } from '../api/client.ts';
import {
  useCurrentProject,
  useExplain,
  useExplainerSettings,
  useExplanations,
  useRateExplanation,
} from '../api/queries.ts';
import type {
  ArtifactView,
  ExplanationSource,
  FailureExplanation,
  FailureGroupView,
} from '../api/types.ts';
import { primaryButton, secondaryButton } from '../components/buttons.ts';
import { formatAbsolute } from '../lib/time.ts';
import { ArtifactButton } from '../failures/ArtifactButton.tsx';
import { FailureCategoryBadge } from '../failures/FailureCategoryBadge.tsx';

// PRD-15 FR-5: the opt-in AI suggestion for a failure group. Every answer carries the API's
// notice ("AI-generated suggestion — verify with evidence"); its citations link to the exact
// failures, log lines and artifacts it used; a discarded answer shows why and none of its text.
// Nothing here can change the group's category: the override form above is the only way.

const heading = 'font-mono text-[11px] font-medium uppercase tracking-[0.06em] text-text-muted';

function artifactsById(group: FailureGroupView): Map<string, ArtifactView> {
  const out = new Map<string, ArtifactView>();
  for (const o of group.occurrences) for (const a of o.artifacts) out.set(a.id, a);
  return out;
}

function Citation({ source, group }: { source: ExplanationSource; group: FailureGroupView }) {
  const artifacts = artifactsById(group);
  if (source.kind === 'GROUP') {
    return (
      <li className="flex flex-col gap-0.5">
        <span>
          <span className="font-mono">{source.id}</span> the group:{' '}
          <a href="#normalised">normalised message</a> and its counted facts
        </span>
      </li>
    );
  }
  if (source.kind === 'LOG') {
    const log = source.artifactId ? artifacts.get(source.artifactId) : undefined;
    return (
      <li className="flex flex-col gap-1">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-mono">{source.id}</span> log lines {source.firstLine}–
          {source.lastLine}
          {source.runId ? (
            <Link to={`/runs/${source.runId}`} className="font-mono">
              run {source.runId.slice(0, 8)}
            </Link>
          ) : null}
          {source.engine ? <span className="font-mono">{source.engine}</span> : null}
          {log ? <ArtifactButton artifact={log} /> : null}
        </span>
        <details>
          <summary className="cursor-pointer text-body-sm text-text-secondary">
            the lines that were sent
          </summary>
          <pre className="mt-1 whitespace-pre-wrap font-mono text-mono-sm">{source.text}</pre>
        </details>
      </li>
    );
  }
  const occurrence = group.occurrences.find(
    (o) => o.attemptId === source.attemptId && (o.caseKey ?? null) === (source.caseKey ?? null),
  );
  return (
    <li className="flex flex-col gap-1">
      <span className="flex flex-wrap items-center gap-2">
        <span className="font-mono">{source.id}</span>
        {source.runId ? (
          <Link to={`/runs/${source.runId}`} className="font-mono">
            run {source.runId.slice(0, 8)}
          </Link>
        ) : null}
        <span className="font-mono">
          {source.caseKey ?? 'whole target'} · {source.engine} · {source.status}
          {source.attemptNo && source.attemptNo > 1 ? ` · attempt ${source.attemptNo}` : ''}
        </span>
        {occurrence?.artifacts.map((a) => (
          <ArtifactButton key={a.id} artifact={a} />
        ))}
      </span>
    </li>
  );
}

function Feedback({ explanation, groupId }: { explanation: FailureExplanation; groupId: string }) {
  const rate = useRateExplanation(groupId);
  const f = explanation.feedback;
  const problem = rate.error instanceof ApiError ? rate.error.problem : null;
  return (
    <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Was this useful?">
      <span className="text-body-sm text-text-secondary">Was this useful?</span>
      {[
        { helpful: true, label: 'Helpful', count: f.helpful, glyph: '▲' },
        { helpful: false, label: 'Not helpful', count: f.unhelpful, glyph: '▼' },
      ].map((b) => (
        <button
          key={b.label}
          type="button"
          className={`${secondaryButton} h-7 px-2.5 text-body-sm aria-pressed:border-info aria-pressed:text-info`}
          aria-pressed={f.mine === b.helpful}
          disabled={rate.isPending}
          onClick={() => rate.mutate({ id: explanation.id, helpful: b.helpful })}
        >
          <span aria-hidden="true">{b.glyph}</span> {b.label}{' '}
          <span className="font-mono text-text-muted">{b.count}</span>
        </button>
      ))}
      {problem ? (
        <span role="alert" className="text-body-sm text-danger">
          {problem.detail}
        </span>
      ) : null}
    </div>
  );
}

function Meta({ explanation }: { explanation: FailureExplanation }) {
  const u = explanation.usage;
  return (
    <p className="font-mono text-[11px] text-text-muted">
      {explanation.provider} · {explanation.model} · {explanation.promptVersion} ·{' '}
      {explanation.evidence.bytes} bytes sent
      {u.inputTokens !== null ? ` · ${u.inputTokens} in / ${u.outputTokens ?? 0} out tokens` : ''} ·
      est. ${u.estimatedCostUsd.toFixed(4)} · {u.latencyMs} ms · asked by {explanation.requestedBy}{' '}
      on {formatAbsolute(explanation.createdAt)}
    </p>
  );
}

export function ExplanationCard({
  explanation,
  group,
}: {
  explanation: FailureExplanation;
  group: FailureGroupView;
}) {
  return (
    <article
      aria-label={`AI suggestion from ${formatAbsolute(explanation.createdAt)}`}
      className="flex flex-col gap-2.5 rounded-card border border-hairline bg-surface p-4"
    >
      <p
        role="note"
        className="rounded-chip border border-warning-rim bg-warning-tint px-2.5 py-1.5 text-body-sm font-medium"
      >
        {explanation.notice}
      </p>
      {explanation.outcome === 'ACCEPTED' ? (
        <>
          <p className="text-body">{explanation.summary}</p>
          <div className="flex flex-wrap items-center gap-2 text-body-sm text-text-secondary">
            <span>Suggested category</span>
            {explanation.suspectedCategory ? (
              <FailureCategoryBadge category={explanation.suspectedCategory} />
            ) : null}
            <span>
              self-reported confidence{' '}
              <span className="font-mono">{explanation.confidence?.toFixed(2)}</span>
            </span>
          </div>
          <p className="text-body-sm text-text-secondary">
            A suggestion only: the group’s category is still{' '}
            <span className="font-mono">{group.category}</span>, from{' '}
            {group.override ? 'the override' : `rule ${group.ruleId}`}. To change it, use the
            override form with your own reason.
          </p>
          <p className="text-body-sm">
            <span className="font-medium">Uncertainty: </span>
            {explanation.uncertainty}
          </p>
          <section aria-label="Cited evidence" className="flex flex-col gap-1">
            <h3 className={heading}>Cited evidence</h3>
            <ul className="flex flex-col gap-1.5 text-body-sm">
              {explanation.citations.map((s) => (
                <Citation key={s.id} source={s} group={group} />
              ))}
            </ul>
          </section>
          <Feedback explanation={explanation} groupId={group.id} />
        </>
      ) : explanation.outcome === 'DISCARDED' ? (
        <p className="text-body-sm">
          The response was discarded: {explanation.outcomeReason}. None of its text is shown or
          kept.
        </p>
      ) : (
        <p className="text-body-sm">No suggestion: {explanation.outcomeReason}.</p>
      )}
      <details>
        <summary className="cursor-pointer text-body-sm text-text-secondary">
          Exactly what was sent ({explanation.evidence.sources.length} sources,{' '}
          {explanation.evidence.bytes} bytes)
        </summary>
        <pre className="mt-1 max-h-80 overflow-auto whitespace-pre-wrap font-mono text-mono-sm">
          {JSON.stringify(explanation.evidence.sources, null, 2)}
        </pre>
      </details>
      <Meta explanation={explanation} />
    </article>
  );
}

export function ExplainPanel({ group }: { group: FailureGroupView }) {
  const { project } = useCurrentProject();
  const settings = useExplainerSettings(project?.id);
  const explain = useExplain(group.id, project?.id);
  const s = settings.data;
  const ready = s?.enabled === true && s.available;
  const list = useExplanations(group.id, s !== undefined);
  const problem = explain.error instanceof ApiError ? explain.error.problem : null;
  const settingsLink = project ? `/projects/${project.id}/explainer` : '/explainer';
  const [latest, ...earlier] = list.data?.items ?? [];

  return (
    <section aria-labelledby="ai-suggestion" className="flex flex-col gap-2">
      <h2 id="ai-suggestion" className={heading}>
        AI suggestion · optional
      </h2>
      {settings.isPending ? (
        <p className="text-body-sm text-text-muted">Checking the explainer…</p>
      ) : null}
      {settings.error ? (
        <p className="text-body-sm text-text-muted">The explainer settings could not be read.</p>
      ) : null}
      {s && !s.available ? (
        <p className="text-body-sm text-text-secondary">
          The explainer is not available on this server: {s.unavailableReason}.
        </p>
      ) : null}
      {s && s.available && !s.enabled ? (
        <p className="text-body-sm text-text-secondary">
          The AI explainer is off for this project. When on, it sends redacted failure text (never
          screenshots or traces) to the {s.provider} provider. An admin can turn it on in{' '}
          <Link to={settingsLink}>explainer settings</Link>.
        </p>
      ) : null}
      {ready ? (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className={primaryButton}
            disabled={explain.isPending}
            aria-busy={explain.isPending}
            onClick={() => explain.mutate()}
          >
            Explain (AI suggestion)
          </button>
          <span className="text-body-sm text-text-muted">
            Sends at most {s.maxEvidenceBytes} bytes of redacted evidence to {s.provider} ({s.model}
            ). {s.requestsToday} of {s.dailyRequestCap} requests used today.{' '}
            <Link to={settingsLink}>What is sent</Link>
          </span>
        </div>
      ) : null}
      {problem ? (
        <p role="alert" className="text-body-sm text-danger">
          {problem.detail}
        </p>
      ) : null}
      {latest ? <ExplanationCard explanation={latest} group={group} /> : null}
      {earlier.length > 0 ? (
        <details>
          <summary className="cursor-pointer text-body-sm text-text-secondary">
            Earlier suggestions ({earlier.length})
          </summary>
          <div className="mt-2 flex flex-col gap-2">
            {earlier.map((e) => (
              <ExplanationCard key={e.id} explanation={e} group={group} />
            ))}
          </div>
        </details>
      ) : null}
    </section>
  );
}

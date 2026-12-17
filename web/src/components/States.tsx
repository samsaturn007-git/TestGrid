import { IconAlertCircleFilled, IconInbox } from '@tabler/icons-react';
import type { ReactNode } from 'react';
import { ApiError } from '../api/client.ts';

export function EmptyState({
  title,
  children,
  icon,
}: {
  title: string;
  children?: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <section className="flex flex-col items-start gap-3 rounded-panel border border-dashed border-hairline-strong bg-surface/60 px-6 py-8">
      <span
        aria-hidden="true"
        className="grid size-10 place-items-center rounded-card border border-hairline bg-raised text-text-muted shadow-card"
      >
        {icon ?? <IconInbox size={20} stroke={1.6} />}
      </span>
      <div className="flex flex-col gap-1">
        <h2 className="text-heading">{title}</h2>
        {children ? <div className="text-body text-text-muted">{children}</div> : null}
      </div>
    </section>
  );
}

/** The label stays readable for everyone; the shimmer lines only hint at what is coming. */
export function LoadingState({ label }: { label: string }) {
  return (
    <div className="flex flex-col gap-2.5">
      <p role="status" className="text-body-sm text-text-muted">
        {label}
      </p>
      <div aria-hidden="true" className="flex flex-col gap-2">
        <span className="tg-skeleton h-3 w-[min(420px,90%)] rounded-tag" />
        <span className="tg-skeleton h-3 w-[min(320px,70%)] rounded-tag" />
        <span className="tg-skeleton h-3 w-[min(220px,50%)] rounded-tag" />
      </div>
    </div>
  );
}

/** Shows the Problem Details title and detail, with the trace ID as small print. */
export function ErrorState({ error, action }: { error: unknown; action?: ReactNode }) {
  const problem = error instanceof ApiError ? error.problem : null;
  const title = problem?.title ?? 'The API could not be reached';
  const detail =
    problem?.detail ??
    (error instanceof ApiError && error.status > 0
      ? `The request failed with HTTP ${error.status}.`
      : 'Check that the API is running, then try again.');

  return (
    <section
      role="alert"
      className="flex items-start gap-3 rounded-panel border border-danger-rim bg-danger-tint/40 px-5 py-4 shadow-card"
    >
      <IconAlertCircleFilled size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-danger" />
      <div className="flex min-w-0 flex-col items-start gap-1.5">
        <h2 className="text-heading text-danger">{title}</h2>
        <p className="text-body text-text-secondary">{detail}</p>
        {problem?.traceId ? (
          <p className="text-mono-sm font-mono text-text-muted">
            Trace ID <code className="select-all text-text-secondary">{problem.traceId}</code>
          </p>
        ) : null}
        {action}
      </div>
    </section>
  );
}

import { IconCompass } from '@tabler/icons-react';
import { Link, Navigate } from 'react-router';
import { useCurrentProject } from '../api/queries.ts';
import { EmptyState, ErrorState, LoadingState } from '../components/States.tsx';
import { Page } from './Page.tsx';

/** `/suites` (and the `G S` shortcut) go to the caller's project once it is known. */
export function SuitesRedirect() {
  const { project, isPending, error } = useCurrentProject();
  if (project) return <Navigate replace to={`/projects/${project.id}/suites`} />;
  return (
    <Page title="Suites">
      {isPending ? <LoadingState label="Loading projects…" /> : null}
      {error ? <ErrorState error={error} /> : null}
      {!isPending && !error ? (
        <EmptyState title="No project">The API returned no project for this caller.</EmptyState>
      ) : null}
    </Page>
  );
}

export function NotFoundPage() {
  return (
    <Page title="Page not found">
      <EmptyState
        title="Nothing lives at this address"
        icon={<IconCompass size={20} stroke={1.6} />}
      >
        <span className="flex flex-col gap-3">
          <span>The link may be old, or the page may have moved.</span>
          <span>
            <Link to="/">Go to the overview</Link>
            <span className="text-text-muted"> or press </span>
            <kbd className="tg-kbd">⌘</kbd> <kbd className="tg-kbd">K</kbd>
            <span className="text-text-muted"> to search.</span>
          </span>
        </span>
      </EmptyState>
    </Page>
  );
}

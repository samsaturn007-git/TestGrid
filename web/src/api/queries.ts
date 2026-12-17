import {
  QueryClient,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { apiSearch, type RunFilters } from '../runs/runFilters.ts';
import { ApiError, apiBlobUrl, apiDelete, apiGet, apiPost, apiPut } from './client.ts';
import type {
  ExplainerSettings,
  ExplainerSettingsRequest,
  ExplanationList,
  FailureExplanation,
  ChaosReport,
  ChaosReportList,
  RunExternalSessions,
  Capabilities,
  CreateRunRequest,
  PageProject,
  PageRunSummary,
  PageSuite,
  RerunRequest,
  RunResponse,
  RunCounts,
  RunResults,
  RunTimeline,
  ArtifactLink,
  CaseHistoryView,
  Engine,
  FailureCategory,
  FailureGroupView,
  OverrideRequest,
  PageFailureGroupSummary,
  RunComparisonView,
  SuiteDetail,
  WorkersResponse,
  CreateQuarantineRequest,
  PolicyUpdateRequest,
  QualityPolicyView,
  Quarantine,
  QuarantineList,
  RunQualityView,
  SchedulerUpdateRequest,
  SchedulerView,
  VisualComparison,
  VisualComparisonList,
  VisualBaselineDetail,
  VisualReviewRequest,
} from './types.ts';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // Retry only what a retry can fix; a 404 or 400 is shown at once.
        retry: (failureCount, error) =>
          failureCount < 2 && (!(error instanceof ApiError) || error.retryable),
      },
      // A POST is never retried behind the user's back: the dialog keeps its idempotency key,
      // so the user's own retry is safe and replays the run if the first one got through.
      mutations: { retry: false },
    },
  });
}

export const queryKeys = {
  projects: ['projects'] as const,
  capabilities: ['capabilities'] as const,
  suites: (projectId: string) => ['projects', projectId, 'suites'] as const,
  suite: (suiteId: string) => ['suites', suiteId] as const,
  // Every run list (any filters) starts with runLists, so one prefix invalidates them all.
  runLists: ['runs', 'list'] as const,
  run: (runId: string) => ['runs', 'detail', runId] as const,
  runResults: (runId: string) => ['runs', 'detail', runId, 'results'] as const,
  runTimeline: (runId: string) => ['runs', 'detail', runId, 'timeline'] as const,
  chaosReports: ['chaos', 'reports'] as const,
  chaosReport: (id: string) => ['chaos', 'reports', id] as const,
  runExternalSessions: (runId: string) => ['runs', 'detail', runId, 'external-sessions'] as const,
  artifactLink: (artifactId: string) => ['artifacts', artifactId, 'link'] as const,
  artifactText: (artifactId: string) => ['artifacts', artifactId, 'text'] as const,
  runCounts: (projectId: string, hours: number) => ['run-counts', projectId, hours] as const,
  workers: ['workers'] as const,
  scheduler: ['scheduler'] as const,
  comparison: (base: string, head: string) => ['runs', 'compare', base, head] as const,
  failureGroupLists: ['failure-groups', 'list'] as const,
  failureGroup: (id: string) => ['failure-groups', 'detail', id] as const,
  caseHistory: (suiteKey: string, caseKey: string) =>
    ['cases', suiteKey, caseKey, 'history'] as const,
  runQuality: (runId: string) => ['runs', 'detail', runId, 'quality'] as const,
  policy: (projectId: string) => ['projects', projectId, 'quality-policy'] as const,
  quarantines: (projectId: string) => ['projects', projectId, 'quarantines'] as const,
  visualLists: ['visual', 'comparisons', 'list'] as const,
  visualComparison: (id: string) => ['visual', 'comparisons', 'detail', id] as const,
  visualBaseline: (id: string) => ['visual', 'baselines', id] as const,
  visualImage: (path: string) => ['visual', 'image', path] as const,
  explainer: (projectId: string) => ['projects', projectId, 'explainer'] as const,
  explanations: (groupId: string) => ['failure-groups', 'detail', groupId, 'explanations'] as const,
};

export function useProjects() {
  return useQuery({
    queryKey: queryKeys.projects,
    queryFn: ({ signal }) => apiGet<PageProject>('/projects', signal),
    staleTime: 5 * 60_000,
  });
}

/** The caller's project. Today CallerScope always resolves the one local project. */
export function useCurrentProject() {
  const query = useProjects();
  return { ...query, project: query.data?.items[0] ?? null };
}

/** Deployment settings; they change only when the API restarts. */
export function useCapabilities() {
  return useQuery({
    queryKey: queryKeys.capabilities,
    queryFn: ({ signal }) => apiGet<Capabilities>('/capabilities', signal),
    staleTime: 5 * 60_000,
  });
}

/** Current suites come from the manifest, which changes only when the API restarts. */
export function useSuites(projectId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.suites(projectId ?? ''),
    queryFn: ({ signal }) =>
      apiGet<PageSuite>(`/projects/${encodeURIComponent(projectId ?? '')}/suites`, signal),
    enabled: projectId !== undefined,
    staleTime: 60_000,
  });
}

/** One suite revision with its cases. A revision never changes, so it never goes stale. */
export function useSuite(suiteId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.suite(suiteId),
    queryFn: ({ signal }) => apiGet<SuiteDetail>(`/suites/${encodeURIComponent(suiteId)}`, signal),
    enabled,
    staleTime: Infinity,
  });
}

export function useCreateRun(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: CreateRunRequest) =>
      apiPost<RunResponse>(`/projects/${encodeURIComponent(projectId)}/runs`, request),
    onSuccess: async (result) => {
      client.setQueryData(queryKeys.run(result.data.id), result.data);
      await client.invalidateQueries({ queryKey: queryKeys.runLists });
    },
  });
}

/**
 * The run list, one keyset page at a time ("Load more"). Filters are part of the key, so each
 * filter combination has its own cache entry and switching back to one is instant.
 */
export function useRunList(filters: RunFilters) {
  return useInfiniteQuery({
    queryKey: [...queryKeys.runLists, filters] as const,
    queryFn: ({ pageParam, signal }) =>
      apiGet<PageRunSummary>(`/runs?${apiSearch(filters, pageParam)}`, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

const TERMINAL = new Set(['PASSED', 'FAILED', 'TIMED_OUT', 'INFRA_ERROR', 'CANCELLED']);
export const isTerminal = (status: string) => TERMINAL.has(status);

/** Fallback refresh while the event stream is down (PRD-05 FR-3). */
export const POLL_MS = 5_000;

/**
 * One run's snapshot. Live updates (useRunEvents) refetch it on each event; `poll` is the
 * fallback after the stream has failed, so the page is never left on a stale RUNNING. A
 * finished run doesn't change and is never polled.
 */
export function useRun(runId: string, poll = false) {
  return useQuery({
    queryKey: queryKeys.run(runId),
    queryFn: ({ signal }) => apiGet<RunResponse>(`/runs/${encodeURIComponent(runId)}`, signal),
    refetchInterval: (query) =>
      poll && !(query.state.data && isTerminal(query.state.data.status)) ? POLL_MS : false,
  });
}

/** Every attempt with its case results. Refetched whenever the run itself changes. */
export function useRunResults(runId: string, runVersion: string | undefined) {
  return useQuery({
    queryKey: [...queryKeys.runResults(runId), runVersion] as const,
    queryFn: ({ signal }) =>
      apiGet<RunResults>(`/runs/${encodeURIComponent(runId)}/results`, signal),
    enabled: runVersion !== undefined,
    placeholderData: (previous) => previous,
  });
}

/** Heartbeats arrive without events, so an unfinished run's timeline also refreshes on a timer. */
export const TIMELINE_REFRESH_MS = 10_000;

/** PRD-06 FR-7: events by target and attempt, heartbeats and gaps. */
export function useRunTimeline(runId: string, runVersion: string | undefined, live: boolean) {
  return useQuery({
    queryKey: [...queryKeys.runTimeline(runId), runVersion] as const,
    queryFn: ({ signal }) =>
      apiGet<RunTimeline>(`/runs/${encodeURIComponent(runId)}/timeline`, signal),
    enabled: runVersion !== undefined,
    placeholderData: (previous) => previous,
    refetchInterval: live ? TIMELINE_REFRESH_MS : false,
  });
}

/** The API's metadata sync reads BrowserStack every 15 s (contracts §2.5, PRD-09 FR-5). */
export const EXTERNAL_SESSIONS_REFRESH_MS = 15_000;
/** Stop waiting for the sync after 10 minutes on the page (it may be off, or BrowserStack down). */
const EXTERNAL_SESSIONS_MAX_POLLS = 40;

/**
 * PRD-09 FR-8: the run's BrowserStack sessions. Refetched when the run moves on and, while an
 * ended attempt's session hasn't been read from BrowserStack yet, every 15 s for a while.
 */
export function useRunExternalSessions(runId: string, runVersion: string | undefined) {
  return useQuery({
    queryKey: [...queryKeys.runExternalSessions(runId), runVersion] as const,
    queryFn: ({ signal }) =>
      apiGet<RunExternalSessions>(`/runs/${encodeURIComponent(runId)}/external-sessions`, signal),
    enabled: runVersion !== undefined,
    placeholderData: (previous) => previous,
    refetchInterval: (query) => {
      const waiting = query.state.data?.sessions.some(
        (s) => s.fetchedAt === null && s.status !== 'RUNNING',
      );
      return waiting && query.state.dataUpdateCount < EXTERNAL_SESSIONS_MAX_POLLS
        ? EXTERNAL_SESSIONS_REFRESH_MS
        : false;
    },
  });
}

/** A link lasts 5 minutes; refresh it a minute early so an image never points at a dead one. */
const LINK_STALE_MS = 4 * 60_000;

/** PRD-06 FR-4: a short-lived signed URL for one artifact's bytes. */
export function useArtifactLink(artifactId: string | null) {
  return useQuery({
    queryKey: queryKeys.artifactLink(artifactId ?? ''),
    queryFn: async () =>
      (
        await apiPost<ArtifactLink>(
          `/artifacts/${encodeURIComponent(artifactId ?? '')}/links`,
          undefined,
        )
      ).data,
    enabled: artifactId !== null,
    staleTime: LINK_STALE_MS,
    gcTime: LINK_STALE_MS,
    refetchInterval: LINK_STALE_MS,
  });
}

/** The log tail as text, read through a fresh signed link (at most 256 KB). */
export function useArtifactText(artifactId: string | null) {
  return useQuery({
    queryKey: queryKeys.artifactText(artifactId ?? ''),
    queryFn: async ({ signal }) => {
      const link = (
        await apiPost<ArtifactLink>(
          `/artifacts/${encodeURIComponent(artifactId ?? '')}/links`,
          undefined,
        )
      ).data;
      const response = await fetch(link.url, { signal });
      if (!response.ok) throw new ApiError(response.status, null);
      return response.text();
    },
    enabled: artifactId !== null,
    staleTime: Infinity,
  });
}

/** For a download button: a fresh link at the moment of the click. */
export async function freshArtifactLink(artifactId: string): Promise<ArtifactLink> {
  return (
    await apiPost<ArtifactLink>(`/artifacts/${encodeURIComponent(artifactId)}/links`, undefined)
  ).data;
}

export function useCancelRun(runId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => apiPost<RunResponse>(`/runs/${encodeURIComponent(runId)}/cancel`, undefined),
    onSuccess: async (result) => {
      client.setQueryData(queryKeys.run(runId), result.data);
      await client.invalidateQueries({ queryKey: queryKeys.runLists });
    },
  });
}

export function useRerun(runId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: RerunRequest) =>
      apiPost<RunResponse>(`/runs/${encodeURIComponent(runId)}/rerun`, request),
    onSuccess: async (result) => {
      client.setQueryData(queryKeys.run(result.data.id), result.data);
      // The old run now lists the rerun in rerunIds.
      await client.invalidateQueries({ queryKey: queryKeys.run(runId), exact: true });
      await client.invalidateQueries({ queryKey: queryKeys.runLists });
    },
  });
}

/**
 * The Overview and Workers pages have no event stream of their own; they refresh on a timer and
 * say when they were last updated.
 */
export const OVERVIEW_REFRESH_MS = 15_000;
export const WORKERS_REFRESH_MS = 10_000;

export function useRunCounts(projectId: string | undefined, hours = 24) {
  return useQuery({
    queryKey: queryKeys.runCounts(projectId ?? '', hours),
    queryFn: ({ signal }) =>
      apiGet<RunCounts>(
        `/projects/${encodeURIComponent(projectId ?? '')}/run-counts?hours=${hours}`,
        signal,
      ),
    enabled: projectId !== undefined,
    refetchInterval: OVERVIEW_REFRESH_MS,
  });
}

/** The newest runs, for the Overview. Shares the run-list prefix, so new runs invalidate it. */
export function useRecentRuns(limit = 8) {
  return useQuery({
    queryKey: [...queryKeys.runLists, 'recent', limit] as const,
    queryFn: ({ signal }) => apiGet<PageRunSummary>(`/runs?limit=${limit}`, signal),
    refetchInterval: OVERVIEW_REFRESH_MS,
  });
}

export function useWorkers(refreshMs = WORKERS_REFRESH_MS) {
  return useQuery({
    queryKey: queryKeys.workers,
    queryFn: ({ signal }) => apiGet<WorkersResponse>('/workers', signal),
    refetchInterval: refreshMs,
  });
}

/** PRD-11 FR-2: the policy the dispatcher orders by, its aging weight and the global cap. */
export function useScheduler() {
  return useQuery({
    queryKey: queryKeys.scheduler,
    queryFn: ({ signal }) => apiGet<SchedulerView>('/scheduler', signal),
  });
}

/** PUT /scheduler (local profile only; the API answers 403 anywhere else). */
export function useUpdateScheduler() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: SchedulerUpdateRequest) => apiPut<SchedulerView>('/scheduler', request),
    onSuccess: async (view) => {
      client.setQueryData(queryKeys.scheduler, view);
      // The cap is also shown with the worker registry.
      await client.invalidateQueries({ queryKey: queryKeys.workers });
    },
  });
}

/** PRD-07 FR-5: the last 20 results per engine and each engine's health label. */
export const CASE_HISTORY_LIMIT = 20;

export function useCaseHistory(caseKey: string, suiteKey: string | null) {
  return useQuery({
    queryKey: queryKeys.caseHistory(suiteKey ?? '', caseKey),
    queryFn: ({ signal }) =>
      apiGet<CaseHistoryView>(
        `/cases/${encodeURIComponent(caseKey)}/history?suiteKey=${encodeURIComponent(suiteKey ?? '')}&limit=${CASE_HISTORY_LIMIT}`,
        signal,
      ),
    enabled: suiteKey !== null && suiteKey !== '',
  });
}

/** PRD-07 FR-6: `base` is a run ID or `last-green`. */
export function useComparison(base: string | null, head: string | null) {
  return useQuery({
    queryKey: queryKeys.comparison(base ?? '', head ?? ''),
    queryFn: ({ signal }) =>
      apiGet<RunComparisonView>(
        `/runs/compare?base=${encodeURIComponent(base ?? '')}&head=${encodeURIComponent(head ?? '')}`,
        signal,
      ),
    enabled: Boolean(base) && Boolean(head),
  });
}

/** PRD-07 FR-7 list filters; `sinceMs` is a "last seen within" window. */
export interface FailureFilters {
  category: FailureCategory | null;
  engine: Engine | null;
  sinceMs: number | null;
}

interface FailurePageParam {
  cursor: string | null;
  from: string | null;
}

const FIRST_FAILURE_PAGE: FailurePageParam = { cursor: null, from: null };

export function failureSearch(filters: FailureFilters, page: FailurePageParam): string {
  const params = new URLSearchParams();
  if (filters.category) params.set('category', filters.category);
  if (filters.engine) params.set('engine', filters.engine);
  if (page.from) params.set('from', page.from);
  if (page.cursor) params.set('cursor', page.cursor);
  return params.toString();
}

/**
 * The first page fixes the window's start (`from`) and every later page reuses it, so "Load
 * more" pages one consistent set, and the clock is read in the query, not during render.
 */
export function useFailureGroups(filters: FailureFilters) {
  return useInfiniteQuery({
    queryKey: [...queryKeys.failureGroupLists, filters] as const,
    queryFn: async ({ pageParam, signal }) => {
      const from =
        pageParam.from ??
        (filters.sinceMs === null ? null : new Date(Date.now() - filters.sinceMs).toISOString());
      const page = await apiGet<PageFailureGroupSummary>(
        `/failure-groups?${failureSearch(filters, { cursor: pageParam.cursor, from })}`,
        signal,
      );
      return { ...page, from };
    },
    initialPageParam: FIRST_FAILURE_PAGE,
    getNextPageParam: (last): FailurePageParam | undefined =>
      last.nextCursor ? { cursor: last.nextCursor, from: last.from } : undefined,
  });
}

export function useFailureGroup(id: string) {
  return useQuery({
    queryKey: queryKeys.failureGroup(id),
    queryFn: ({ signal }) =>
      apiGet<FailureGroupView>(`/failure-groups/${encodeURIComponent(id)}`, signal),
  });
}

/** FR-3: the answer is the updated group; the list is refetched because its category changed. */
export function useOverrideFailureGroup(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: OverrideRequest) =>
      apiPut<FailureGroupView>(`/failure-groups/${encodeURIComponent(id)}/override`, body),
    onSuccess: async (group) => {
      client.setQueryData(queryKeys.failureGroup(id), group);
      await client.invalidateQueries({ queryKey: queryKeys.failureGroupLists });
    },
  });
}

/** PRD-08 FR-2: polled briefly after the run finishes, until the evaluation exists. */
export const QUALITY_POLL_MS = 2000;

export function useRunQuality(runId: string, finished: boolean) {
  return useQuery({
    queryKey: [...queryKeys.runQuality(runId), finished] as const,
    queryFn: ({ signal }) =>
      apiGet<RunQualityView>(`/runs/${encodeURIComponent(runId)}/quality`, signal),
    enabled: finished,
    // A stored evaluation never changes; only a missing one is worth asking for again.
    staleTime: (query) => (query.state.data?.outcome ? Infinity : 0),
    refetchInterval: (query) =>
      finished && query.state.data && query.state.data.outcome === null ? QUALITY_POLL_MS : false,
  });
}

/** The active policy, or one past version. Versions never change, so they never go stale. */
export function useQualityPolicy(projectId: string, version: number | null) {
  return useQuery({
    queryKey: [...queryKeys.policy(projectId), version] as const,
    queryFn: ({ signal }) =>
      apiGet<QualityPolicyView>(
        `/projects/${encodeURIComponent(projectId)}/quality-policy${version === null ? '' : `?version=${version}`}`,
        signal,
      ),
    staleTime: version === null ? 0 : Infinity,
  });
}

export function useUpdatePolicy(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: PolicyUpdateRequest) =>
      apiPut<QualityPolicyView>(`/projects/${encodeURIComponent(projectId)}/quality-policy`, body),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: queryKeys.policy(projectId) });
      // The cap and autoMode shown with the quarantines come from the policy.
      await client.invalidateQueries({ queryKey: queryKeys.quarantines(projectId) });
    },
  });
}

/** Refreshed every minute: expiry is decided by the server's clock, not by this page. */
export const QUARANTINES_REFRESH_MS = 60_000;

export function useQuarantines(projectId: string) {
  return useQuery({
    queryKey: queryKeys.quarantines(projectId),
    queryFn: ({ signal }) =>
      apiGet<QuarantineList>(`/projects/${encodeURIComponent(projectId)}/quarantines`, signal),
    refetchInterval: QUARANTINES_REFRESH_MS,
  });
}

export function useCreateQuarantine(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreateQuarantineRequest) =>
      (await apiPost<Quarantine>(`/projects/${encodeURIComponent(projectId)}/quarantines`, body))
        .data,
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.quarantines(projectId) }),
  });
}

export function useRevokeQuarantine(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => apiDelete<Quarantine>(`/quarantines/${encodeURIComponent(id)}`),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.quarantines(projectId) }),
  });
}

/** PRD-10 FR-6: the chaos reports. Asked for only where `/capabilities` says chaos is on. */
export function useChaosReports(enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.chaosReports,
    queryFn: ({ signal }) => apiGet<ChaosReportList>('/chaos/reports', signal),
    enabled,
  });
}

export function useChaosReport(id: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.chaosReport(id),
    queryFn: ({ signal }) =>
      apiGet<ChaosReport>(`/chaos/reports/${encodeURIComponent(id)}`, signal),
    enabled,
  });
}

// ---- PRD-14: visual review ---------------------------------------------------------------------

export interface VisualFilters {
  review: VisualComparison['review'] | null;
  runId: string | null;
}

export function useVisualComparisons(filters: VisualFilters) {
  const query = new URLSearchParams();
  if (filters.review) query.set('review', filters.review);
  if (filters.runId) query.set('runId', filters.runId);
  const qs = query.toString();
  return useQuery({
    queryKey: [...queryKeys.visualLists, filters.review, filters.runId],
    queryFn: ({ signal }) =>
      apiGet<VisualComparisonList>(`/visual/comparisons${qs ? `?${qs}` : ''}`, signal),
  });
}

export function useVisualComparison(id: string) {
  return useQuery({
    queryKey: queryKeys.visualComparison(id),
    queryFn: ({ signal }) =>
      apiGet<VisualComparison>(`/visual/comparisons/${encodeURIComponent(id)}`, signal),
  });
}

export function useVisualBaseline(id: string | null) {
  return useQuery({
    queryKey: queryKeys.visualBaseline(id ?? ''),
    queryFn: ({ signal }) =>
      apiGet<VisualBaselineDetail>(`/visual/baselines/${encodeURIComponent(id ?? '')}`, signal),
    enabled: id !== null,
  });
}

/**
 * One pane's PNG as an object URL. Not kept in the cache once unused (gcTime 0), so the pane that
 * shows it can revoke the URL when it unmounts without breaking a later mount.
 */
export function useVisualImage(path: string | null) {
  return useQuery({
    queryKey: queryKeys.visualImage(path ?? ''),
    queryFn: ({ signal }) => apiBlobUrl(path ?? '', signal),
    enabled: path !== null,
    staleTime: Infinity,
    gcTime: 0,
  });
}

/** FR-4: approve or reject with a reason; the answer is the reviewed comparison. */
export function useReviewComparison(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ verb, body }: { verb: 'approve' | 'reject'; body: VisualReviewRequest }) =>
      apiPost<VisualComparison>(`/visual/comparisons/${encodeURIComponent(id)}/${verb}`, body).then(
        (r) => r.data,
      ),
    onSuccess: async (comparison) => {
      client.setQueryData(queryKeys.visualComparison(id), comparison);
      await client.invalidateQueries({ queryKey: queryKeys.visualLists });
      await client.invalidateQueries({ queryKey: ['visual', 'baselines'] });
    },
  });
}

// PRD-15: the opt-in explainer.

export function useExplainerSettings(projectId: string | undefined) {
  return useQuery({
    queryKey: queryKeys.explainer(projectId ?? ''),
    queryFn: ({ signal }) =>
      apiGet<ExplainerSettings>(
        `/projects/${encodeURIComponent(projectId ?? '')}/explainer`,
        signal,
      ),
    enabled: projectId !== undefined,
  });
}

export function useUpdateExplainerSettings(projectId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (request: ExplainerSettingsRequest) =>
      apiPut<ExplainerSettings>(`/projects/${encodeURIComponent(projectId)}/explainer`, request),
    onSuccess: (settings) => client.setQueryData(queryKeys.explainer(projectId), settings),
  });
}

export function useExplanations(groupId: string, enabled: boolean) {
  return useQuery({
    queryKey: queryKeys.explanations(groupId),
    queryFn: ({ signal }) =>
      apiGet<ExplanationList>(
        `/failure-groups/${encodeURIComponent(groupId)}/explanations`,
        signal,
      ),
    enabled,
  });
}

export function useExplain(groupId: string, projectId: string | undefined) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () =>
      apiPost<FailureExplanation>(
        `/failure-groups/${encodeURIComponent(groupId)}/explanations`,
        undefined,
      ),
    onSettled: async () => {
      // Today's usage moved whether or not an answer came back.
      await client.invalidateQueries({ queryKey: queryKeys.explanations(groupId) });
      if (projectId) await client.invalidateQueries({ queryKey: queryKeys.explainer(projectId) });
    },
  });
}

export function useRateExplanation(groupId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, helpful }: { id: string; helpful: boolean }) =>
      apiPut<FailureExplanation>(`/explanations/${encodeURIComponent(id)}/feedback`, { helpful }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: queryKeys.explanations(groupId) });
    },
  });
}

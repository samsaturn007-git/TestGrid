// PRD-09 FR-8: BrowserStack failures said plainly. The API's problem details and the cloud
// worker's error messages name what went wrong (contracts §4, §7; worker/src/browserstack); this
// sorts them into the few cases a person can act on, each with what to do. Pure, so every rule has
// a direct test.

export type CloudErrorKind = 'auth' | 'quota' | 'rate-limit' | 'setup' | 'unavailable';

export const CLOUD_ERROR_HELP: Record<CloudErrorKind, { title: string; help: string }> = {
  auth: {
    title: 'BrowserStack credentials',
    help: 'BrowserStack refused the username or access key, or they are not set. Set BROWSERSTACK_USERNAME and BROWSERSTACK_ACCESS_KEY in the environment of the API and the cloud worker, then restart them. TestGrid never stores them.',
  },
  quota: {
    title: 'Cloud session budget',
    help: 'This run would go over the BrowserStack session budget (BROWSERSTACK_MAX_SESSIONS_PER_RUN per run, BROWSERSTACK_MAX_SESSIONS_PER_DAY per UTC day), or the account has no free parallel session. Choose fewer cloud profiles, wait for the daily budget to reset at midnight UTC, or raise the cap deliberately.',
  },
  'rate-limit': {
    title: 'BrowserStack rate limit',
    help: 'BrowserStack answered 429 Too Many Requests and kept doing so after TestGrid waited and retried. Rerun later; TestGrid already keeps well under the published 1600 requests per 5 minutes.',
  },
  setup: {
    title: 'Cloud worker setup',
    help: 'No cloud worker could run this target: it needs the opt-in worker-cloud image with the BrowserStack SDK, and the same manifest profiles as the API.',
  },
  unavailable: {
    title: 'BrowserStack is off on this deployment',
    help: 'Cloud profiles need TESTGRID_BROWSERSTACK_ENABLED=true and both credentials on the API. Local engines keep working without them.',
  },
};

const RULES: [CloudErrorKind, RegExp][] = [
  ['quota', /budget|BROWSERSTACK_MAX_SESSIONS|parallel session|queued session/i],
  ['rate-limit', /\b429\b|rate limit|too many requests/i],
  [
    'auth',
    /\b401\b|\b403\b|username or access key|refused access|unauthori[sz]ed|BROWSERSTACK_USERNAME|BROWSERSTACK_ACCESS_KEY/i,
  ],
  ['setup', /SDK is not installed|worker-cloud|not in this worker's manifest/i],
  ['unavailable', /not enabled on this deployment|TESTGRID_BROWSERSTACK_ENABLED/i],
];

/** The kind of a cloud failure from its message, or null when it is not about the cloud. */
export function cloudErrorKind(message: string | null | undefined): CloudErrorKind | null {
  if (!message) return null;
  for (const [kind, pattern] of RULES) {
    if (pattern.test(message)) return kind;
  }
  return null;
}

/** The problem type slug of a refused BROWSERSTACK target (contracts §6). */
export const EXECUTOR_UNAVAILABLE = 'https://testgrid.local/problems/executor-unavailable';

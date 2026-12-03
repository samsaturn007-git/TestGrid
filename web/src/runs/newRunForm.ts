import type { CreateRunRequest, Engine, FieldError, FixtureMode, Suite } from '../api/types.ts';

// Pure form logic for the new-run dialog (PRD-05 FR-2), kept apart from the component so each
// rule has a direct test. The API checks all of it again; these checks only save a round trip.

export const ENGINES: readonly Engine[] = ['chromium', 'firefox', 'webkit'];

/** What each fixture mode makes the demo shop do (SECURITY_AND_TEST_STRATEGY fixture table). */
export const FIXTURE_DESCRIPTIONS: Record<FixtureMode, string> = {
  PASS: 'The shop behaves correctly, so the cases pass.',
  PRODUCT_DEFECT: 'The shop computes a wrong total: a reproducible FAILED with ASSERTION.',
  AUTOMATION_FLAKE: 'A seeded delay makes results flaky: FLAKY or alternating results.',
  SELECTOR_DRIFT: 'A test ID is renamed: FAILED with SELECTOR_NOT_FOUND.',
  TIMEOUT: 'The shop API stops answering: TIMED_OUT with TEST_TIMEOUT.',
};

export const SEED_MAX = 2_147_483_647;
export const DEFAULT_SEED = '42';

export interface NewRunValues {
  suiteKey: string;
  engines: Engine[];
  /** PRD-09: cloud profile keys, in the capabilities' order. Never preselected (paid sessions). */
  profiles: string[];
  /** Only sent when the deployment allows fixtures and the suite declares the mode. */
  fixtureMode: FixtureMode | null;
  seed: string;
  branch: string;
  commitSha: string;
}

export type FormField =
  'suite' | 'engines' | 'profiles' | 'fixtureMode' | 'seed' | 'branch' | 'commitSha';

/** Contracts §4: a run has 1 to 3 targets, local engines and cloud profiles together. */
export const MAX_TARGETS = 3;
export type FormErrors = Partial<Record<FormField, string>>;

// The same rules as the API's CreateRunRequest (contracts §4, create-run validation).
const COMMIT_SHA = /^[0-9a-f]{7,64}$/;
const BRANCH = /^(?!.*\.\.)[A-Za-z0-9._/-]{1,200}$/;
const SEED = /^\d{1,10}$/;

/** The starting values for a suite: every allowed engine, and PASS when fixtures are on. */
export function initialValues(suite: Suite | undefined, fixturesAllowed: boolean): NewRunValues {
  return {
    suiteKey: suite?.suiteKey ?? '',
    engines: suite ? ENGINES.filter((e) => suite.allowedEngines.includes(e)) : [],
    profiles: [],
    fixtureMode: defaultFixtureMode(suite, fixturesAllowed),
    seed: DEFAULT_SEED,
    branch: '',
    commitSha: '',
  };
}

export function defaultFixtureMode(
  suite: Suite | undefined,
  fixturesAllowed: boolean,
): FixtureMode | null {
  if (!fixturesAllowed || !suite || suite.fixtureModes.length === 0) return null;
  return suite.fixtureModes.includes('PASS') ? 'PASS' : (suite.fixtureModes[0] ?? null);
}

/** Suites a run can use: current and enabled (the API answers 422 unknown-suite otherwise). */
export function runnableSuites(suites: readonly Suite[]): Suite[] {
  return suites.filter((s) => s.current && s.enabled);
}

export function validate(
  values: NewRunValues,
  suite: Suite | undefined,
  cloud: { available: boolean; profileKeys: readonly string[] } = {
    available: false,
    profileKeys: [],
  },
): FormErrors {
  const errors: FormErrors = {};
  if (!suite) errors.suite = 'Choose a suite.';
  const targets = values.engines.length + values.profiles.length;
  if (targets === 0) {
    errors.engines = cloud.available
      ? 'Choose at least one engine or cloud profile.'
      : 'Choose at least one engine.';
  } else if (suite && values.engines.some((e) => !suite.allowedEngines.includes(e))) {
    errors.engines = 'Choose only engines this suite allows.';
  } else if (targets > MAX_TARGETS) {
    errors.engines = `Choose at most ${MAX_TARGETS} targets in all (engines and cloud profiles).`;
  }
  if (values.profiles.length > 0) {
    if (!cloud.available) {
      errors.profiles = 'BrowserStack is not available on this deployment.';
    } else if (values.profiles.some((p) => !cloud.profileKeys.includes(p))) {
      errors.profiles = 'Choose only listed cloud profiles.';
    }
  }
  if (values.fixtureMode !== null) {
    if (suite && !suite.fixtureModes.includes(values.fixtureMode)) {
      errors.fixtureMode = 'This suite does not declare that fixture mode.';
    }
    const seed = values.seed.trim();
    if (!SEED.test(seed) || Number(seed) > SEED_MAX) {
      errors.seed = `Use a whole number from 0 to ${SEED_MAX.toLocaleString('en-US')}.`;
    }
  }
  const branch = values.branch.trim();
  if (branch !== '' && !BRANCH.test(branch)) {
    errors.branch = 'Use letters, digits and . _ / - only, with no "..".';
  }
  const sha = values.commitSha.trim();
  if (sha !== '' && !COMMIT_SHA.test(sha)) {
    errors.commitSha = 'Use 7 to 64 lowercase hex characters (0–9, a–f).';
  }
  return errors;
}

/**
 * The request body without the idempotency key. Empty optional fields are left out rather than
 * sent as "", which the API would reject (a branch needs at least one character).
 */
export function buildRequest(values: NewRunValues): Omit<CreateRunRequest, 'idempotencyKey'> {
  const branch = values.branch.trim();
  const commitSha = values.commitSha.trim();
  const source = {
    ...(branch ? { branch } : {}),
    ...(commitSha ? { commitSha } : {}),
  };
  return {
    suiteKey: values.suiteKey,
    // Sorted in canonical engine order, so ticking boxes in a different order is the same run.
    targets: [
      ...ENGINES.filter((e) => values.engines.includes(e)).map((engine) => ({
        executor: 'LOCAL' as const,
        engine,
      })),
      // PRD-09: a cloud target names a profile, never raw capabilities (ADR-006).
      ...values.profiles.map((profileKey) => ({ executor: 'BROWSERSTACK' as const, profileKey })),
    ],
    trigger: 'MANUAL',
    ...(values.fixtureMode !== null
      ? { fixture: { mode: values.fixtureMode, seed: Number(values.seed.trim()) } }
      : {}),
    ...(Object.keys(source).length > 0 ? { source } : {}),
  };
}

/** Maps an API field path (`targets[1].engine`, `source.commitSha`) to the input it belongs to. */
export function formFieldFor(apiField: string): FormField | null {
  if (apiField === 'suiteKey') return 'suite';
  if (/^targets\[\d+\]\.profileKey$/.test(apiField)) return 'profiles';
  if (apiField === 'targets' || apiField.startsWith('targets[')) return 'engines';
  if (apiField === 'fixture' || apiField === 'fixture.mode') return 'fixtureMode';
  if (apiField === 'fixture.seed') return 'seed';
  if (apiField === 'source.branch') return 'branch';
  if (apiField === 'source.commitSha') return 'commitSha';
  return null;
}

/** Field errors from a Problem body, grouped by input; the rest stay in the dialog's alert. */
export function apiFieldErrors(errors: readonly FieldError[] | undefined): {
  byField: FormErrors;
  unmapped: FieldError[];
} {
  const byField: FormErrors = {};
  const unmapped: FieldError[] = [];
  for (const error of errors ?? []) {
    const field = formFieldFor(error.field);
    if (field && !byField[field]) byField[field] = error.message;
    else if (!field) unmapped.push(error);
  }
  return { byField, unmapped };
}

/**
 * One idempotency key per distinct request. Sending the same body again (a retry after a
 * timeout or a lost answer) reuses the key, so the API replays the first run instead of
 * starting a second one; changing anything gets a fresh key instead of a 409.
 */
export class IdempotencyKeys {
  private last: { body: string; key: string } | null = null;
  private readonly newKey: () => string;

  constructor(newKey: () => string = () => crypto.randomUUID()) {
    this.newKey = newKey;
  }

  keyFor(request: Omit<CreateRunRequest, 'idempotencyKey'>): string {
    const body = JSON.stringify(request);
    if (this.last?.body !== body) this.last = { body, key: this.newKey() };
    return this.last.key;
  }
}

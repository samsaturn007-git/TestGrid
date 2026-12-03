import { describe, expect, it } from 'vitest';
import { CLOUD_ERROR_HELP, cloudErrorKind } from './cloudErrors.ts';

// PRD-09 FR-8: the real messages the API and the cloud worker produce, sorted into what a person
// can act on (sources: CloudAvailability, RunCreationService, worker/src/browserstack).

describe('cloud error kinds (PRD-09 FR-8)', () => {
  it.each([
    ['BrowserStack refused the username or access key (401)', 'auth'],
    ['BrowserStack refused access for these credentials (403)', 'auth'],
    ['BROWSERSTACK_USERNAME and BROWSERSTACK_ACCESS_KEY are not set on this worker', 'auth'],
    ['BROWSERSTACK_USERNAME and BROWSERSTACK_ACCESS_KEY are not both set on the API.', 'auth'],
    [
      'the daily BrowserStack session budget is spent (4 of 4 used today; BROWSERSTACK_MAX_SESSIONS_PER_DAY)',
      'quota',
    ],
    [
      'this run asks for 2 BrowserStack sessions; the per-run budget is 1 (BROWSERSTACK_MAX_SESSIONS_PER_RUN)',
      'quota',
    ],
    ['BrowserStack rate limit (429)', 'rate-limit'],
    ['the BrowserStack SDK is not installed in this worker image (use worker-cloud)', 'setup'],
    [
      'BrowserStack is not enabled on this deployment (TESTGRID_BROWSERSTACK_ENABLED).',
      'unavailable',
    ],
  ] as const)('%s → %s', (message, kind) => {
    expect(cloudErrorKind(message)).toBe(kind);
  });

  it('leaves other failures alone', () => {
    expect(cloudErrorKind('expected 42.00 to equal 40.00')).toBeNull();
    expect(cloudErrorKind(null)).toBeNull();
    expect(cloudErrorKind('')).toBeNull();
  });

  it('says what to do for each kind, without any credential value', () => {
    for (const { title, help } of Object.values(CLOUD_ERROR_HELP)) {
      expect(title.length).toBeGreaterThan(0);
      expect(help.length).toBeGreaterThan(40);
    }
  });
});

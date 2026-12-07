import { z } from 'zod';

// The claim payload from POST /internal/v1/targets/{targetId}/claim (contracts §7), validated before the
// worker acts on it: the API is trusted, but a bug there must not become a Playwright flag.
export const ENGINE = z.enum(['chromium', 'firefox', 'webkit']);
export const FIXTURE_MODE = z.enum([
  'PASS',
  'PRODUCT_DEFECT',
  'AUTOMATION_FLAKE',
  'SELECTOR_DRIFT',
  'TIMEOUT',
]);
const KEY = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export const Claim = z.strictObject({
  attemptId: z.uuid(),
  attemptNo: z.number().int().min(1),
  runId: z.uuid(),
  targetId: z.uuid(),
  leaseToken: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  leaseTtlSeconds: z.number().int().min(2),
  heartbeatIntervalSeconds: z.number().int().min(1),
  suite: z.strictObject({
    suiteKey: z.string().regex(KEY).max(64),
    revision: z.string().regex(/^[0-9a-f]{12}$/),
  }),
  engine: ENGINE,
  // PRD-09 (CONFLICT_REGISTER N39): which executor runs the target and, for a cloud target, the
  // manifest profile. An API that predates them sends neither: a LOCAL target.
  executor: z.enum(['LOCAL', 'BROWSERSTACK']).default('LOCAL'),
  profileKey: z
    .string()
    .regex(/^bs-[a-z0-9]+(-[a-z0-9]+)*$/)
    .max(64)
    .nullable()
    .default(null),
  // PRD-09 budget guard (N45): today's BrowserStack sessions, this one included, and the cap.
  cloudBudget: z
    .strictObject({
      sessionsToday: z.number().int().min(0),
      maxPerDay: z.number().int().min(0),
    })
    .nullable()
    .default(null),
  caseKeys: z.array(z.string().regex(KEY).max(64)).min(1).max(500),
  fixture: z.strictObject({ mode: FIXTURE_MODE, seed: z.number().int().min(0) }).nullable(),
  timeoutMs: z.number().int().min(1000),
  // PRD-11 FR-3: the target's shard of its engine, or null for an unsharded run. For
  // PLAYWRIGHT_NATIVE, caseKeys is the split Playwright's --shard makes (CONFLICT_REGISTER N56).
  shard: z
    .strictObject({
      mode: z.enum(['PLAYWRIGHT_NATIVE', 'DURATION_BALANCED']),
      index: z.number().int().min(0).max(3),
      count: z.number().int().min(1).max(4),
    })
    .refine((s) => s.index < s.count, { message: 'shard index must be below the count' })
    .nullable()
    .default(null),
});
export type Claim = z.infer<typeof Claim>;

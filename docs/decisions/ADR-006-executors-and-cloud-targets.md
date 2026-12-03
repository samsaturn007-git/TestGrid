# ADR-006: Executors and cloud targets

**Date:** 2026-12-01 | **Status:** Accepted (developer, PRD-09 kickoff: CONFLICT_REGISTER N39–N44)

## Context
PRD-09 adds BrowserStack Automate as a second way to run a registered suite. Everything before it assumes three local engines: `run_targets.engine` is NOT NULL with `chromium/firefox/webkit`, dispatch routes on `tg.targets.<engine>`, and case health, comparison and the quality policy all key on the engine. A cloud browser is not a local engine: "Windows 11 · Chrome" and the local `chromium` target are different platforms, and BrowserStack's "Safari" for Playwright is Playwright's own WebKit build (`docs/integrations/browserstack.md` §3). Folding a cloud result into the local engine's history would make the analytics lie (FR-6). The SDK that launches cloud runs also brings a large dependency tree (§1).

## Options considered
- **A. Treat a cloud profile as an engine value.** Smallest change; it breaks the `Engine` enum's meaning, the database CHECK, and every engine-keyed aggregate. Rejected.
- **B. Profile as the identity, engine as a launch detail.** The client names a manifest `profileKey`; the profile declares the Playwright engine it drives, which fills `engine` for launching only. Cloud results are kept under `browserstack:<profileKey>`. Needs care in each aggregate, but every label stays true.
- **C. A separate table for cloud targets.** Clean separation, but every reader of `run_targets` (dispatch, reaper, timeline, results, quality) would need a second path. Rejected for its blast radius.

## Decision
Option B.
- **Requests:** a target is `{executor: LOCAL, engine}` or `{executor: BROWSERSTACK, profileKey}`; a cloud target never names an engine. `target_key` is `local:<engine>:0` or `browserstack:<profileKey>:0`.
- **Profiles** live in the manifest's top-level `profiles` allowlist (N40), checked by the JSON Schema and by both loaders: unique keys, a browser that drives the declared engine, a version only for branded `chrome` and `edge`. No raw capability ever comes from a client (ADR-003).
- **Availability** (N41, N42): BrowserStack is opt-in (`TESTGRID_BROWSERSTACK_ENABLED` plus both credentials, from the environment only). Otherwise a BROWSERSTACK target is `422 executor-unavailable` with the reason, and `GET /capabilities` lists the profiles disabled with that reason.
- **Worker** (FR-2): an `Executor { id; supports(target); execute(ctx, signal) }` interface. The claim carries `executor` and `profileKey`; the worker picks the first executor that supports the target, and a target no executor supports completes `INFRA_ERROR` / `CONFIG`. `LocalPlaywrightExecutor` is the PRD-03 runner behind the interface, unchanged.
- **Routing and analytics** (T4, T5): cloud targets get their own queue, `tg.targets.browserstack`, consumed only by a cloud-enabled worker; case health, comparison and the quality policy keep cloud results under `browserstack:<profileKey>`.
- **SDK isolation** (N44): the BrowserStack SDK is installed only in an opt-in cloud worker image, pinned exactly; the default image, the default install and CI never carry it. The executor interface keeps Playwright's own `connect` path as a fallback.
- **Reaching the demo shop** (N43): through BrowserStack Local, only with the cloud executor; no live run, binary download or paid session without the developer's go-ahead.

We do **not** claim that a cloud profile and a local engine are interchangeable, nor that a session's remote status says whether tests passed: TestGrid's own Playwright results decide, and the remote status only explains a target with no results.

## Consequences
- Every engine-keyed aggregate must decide what a cloud target is before cloud runs exist (T4/T5); until then the API refuses them (AC-1), so no cloud row can reach an aggregate early.
- The `run_targets.engine` column keeps its CHECK; for a cloud target it holds the profile's launch engine and is never shown as the label.
- Rollback: remove the `profiles` array and disable BrowserStack; LOCAL runs are untouched.
- Tests: the worker's `executor.test.ts` and `profiles.test.ts`; the API's `CapabilityProfilesTest`, `CloudAvailabilityTest`, `CloudTargetApiTest`; existing worker and API suites unchanged (FR-2 "no behaviour change").

## Verification
PRD-09 T2 tests above; T3 adds the HTTP mock and contract tests (CLOUD-002); `docs/evidence/PRD-09.md` at the end.

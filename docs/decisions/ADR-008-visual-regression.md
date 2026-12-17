# ADR-008: Visual regression: the API compares captures with Playwright's colour metric, baselines are versioned rows, approval is a scoped and audited write

**Date:** 2026-12-16 | **Status:** Accepted

## Context

PRD-14 is optional: screenshot baselines per engine, viewport and fixture state; a visible diff when the UI changes; an approve-or-reject step that is permissioned, audited and versioned; and an optional gate rule that doesn't block by default. FR-1 asks to choose the diff approach (Playwright's `toHaveScreenshot`, pixelmatch or odiff) with licences checked. Constraints from the rest of TestGrid:

- The database is the source of truth, and artifacts go through `ArtifactStore` with server-generated keys (ADR-005).
- A visual difference must not turn a functional case `FAILED`: that would feed fingerprints, flaky analytics and the run status with something that isn't a test failure, and FR-5 says the gate rule is off by default.
- Clients never supply paths, URLs or code (ADR-003). The worker is internal and authenticated, but its report comes from a child process and is checked like evidence files (PRD-06).
- No new dependency without a reason; versions are verified, not remembered.

## Options considered

- **A. `expect(page).toHaveScreenshot()` in the specs.** Playwright compares with its bundled pixelmatch and writes expected, actual and diff PNGs. But the expected file must be on disk before the run, so the worker would have to fetch baselines first, and a mismatch fails the test, which changes the case status, the run aggregate and failure intelligence. The diff numbers are only in an error message. The decision would sit in the worker, not with the database.
- **B. pixelmatch (ISC, 8.0.0) or odiff (`odiff-bin` 4.5.1, MIT) in the worker.** Keeps the case status clean, but the worker still needs the baseline bytes before it can compare, and the outcome is whatever the worker reports. odiff is a native binary: another per-architecture download in the worker image.
- **C. Capture in the spec, compare in the API.** The spec takes a stable `page.screenshot()` and attaches it. The worker uploads it under its lease, like an artifact. The API decodes it with the JDK and compares it with the active baseline, using the same per-pixel YIQ colour distance Playwright uses. No new library; the outcome and its thresholds are stored by the service that owns baselines and approvals.

## Decision

**Option C.**

- **Capture** (`worker/suites/support/visual.ts`): `captureSnapshot(page, testInfo, name)` waits for `document.fonts.ready`, then calls `page.screenshot({ animations: 'disabled', caret: 'hide', scale: 'css' })`. It attaches the PNG as `tg-snapshot:<name>:<width>x<height>:<browser version>`. It never fails the test. Stability comes from the worker image pinned by digest (fonts and browser builds, `docs/VERSIONS.md`), the engine's Playwright device viewport, and a fresh fixture session per test.
- **Upload** (`POST /internal/v1/attempts/{id}/snapshots`, contracts §7): this runs for every attempt with results, passing ones included, under the lease. The checks run before any byte is stored: strict query patterns, a case key of the claim, at most 5 MB, PNG magic bytes, and at most 4096 px per side, read from the header before decoding. That last check stops a decompression bomb.
- **Compare** (`VisualDiff`): it counts pixels whose YIQ delta exceeds `pixelThreshold² × 35215`. That is pixelmatch's formula (Kotsarenko and Ramos, 2010), with the coefficients Playwright 1.65.1 bundles. I checked them against `playwright-core/lib/coreBundle.js` in this repository. So `pixelThreshold` means what Playwright's `threshold` means; the default is 0.2, Playwright's default. A comparison is a `MATCH` when `diffPixels ≤ maxDiffRatio × width × height` (default 0.001). A size change is a `DIFF`. A baseline from a different browser version is `VERSION_MISMATCH` whatever the pixels say. Both thresholds are stored on each comparison (FR-3).
- **Not excused:** anti-aliased pixels. pixelmatch skips them by default. Capture here is the same pinned build every time, so anti-aliasing doesn't move between runs, and excusing it would also hide a one-pixel border change.
- **Storage** (V25): `visual_comparisons` holds immutable facts with a review written once, from `UNREVIEWED`. `visual_baselines` holds the versions per key `(suite, case, snapshot, engine, viewport, fixture mode)`, with one active version (a partial unique index); old versions are kept. Bytes live in the artifact store; the orphan sweeper knows these keys. A `MATCH` keeps no image of its own.
- **Approval** (`POST /api/v1/visual/comparisons/{id}/approve|reject`): this needs the new `baseline:write` scope and a reason, and writes an audit row. Approving takes a per-key advisory lock and is refused with `409 baseline-conflict` if the key's active baseline is no longer the one the comparison used. So nobody replaces a baseline they haven't seen.
- **Gate:** the `visual-diff` rule counts `DIFF` and `VERSION_MISMATCH`. It is non-blocking unless the policy's optional `visualDiff.blocking` is true.

**Licences** (checked 2026-12-16 with `npm view`): pixelmatch 8.0.0 ISC; odiff-bin 4.5.1 MIT; pngjs 7.0.0 MIT; @playwright/test Apache-2.0. None is added. The formula is implemented from the paper and the published coefficients; no pixelmatch code is copied. Java's `javax.imageio` ships with the JDK (GPLv2 with the Classpath Exception), as the API already does.

**Not claimed:** equivalence with Percy, Argos or Chromatic. Pixel equality across operating systems. Any judgement of what a change means: a reviewer decides that.

## Consequences

- Diffs never change a case, a target or a run. A visual regression shows in the review queue and in the `visual-diff` rule, and blocks a deploy only if the policy says so.
- Baselines are per browser build. A Playwright upgrade turns every comparison into `VERSION_MISMATCH` until each key is re-approved: deliberate, but a chore after each upgrade.
- Comparison images are kept as long as their rows (no retention yet). Only non-matching captures store bytes, which bounds growth by the rate of change, not the rate of runs.
- The dashboard's `ui` token gets `baseline:write`, so anyone who can open the dashboard can approve, as with quarantines and policy changes. The dashboard is for a trusted network (ADR-007).
- Rollback: a new policy version with `visualDiff.blocking: false` turns the gate off. Not running `visual-smoke` stops captures. The tables are additive.

## Verification

VIS-001 to VIS-006 in `docs/SYSTEM_TEST_MATRIX.md`: `VisualDiffTest` (stable, noisy, real change, size, alpha, threshold bounds, header bomb), `VisualApiTest` (end to end through both ports, authorisation, audit, versions, staleness, version mismatch, immutability), the `visual-diff` cases in `QualityRulesTest`, worker `snapshots.test.ts`, web `visual.test.tsx`, and the live runs in `docs/evidence/PRD-14.md`.

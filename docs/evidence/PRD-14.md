# Evidence — PRD-14

**PRD:** `prds/PRD-14-visual-regression-optional.md`
**Branch / commits:** `prd-14/visual-regression`, rebased onto main at `a3ed0a0` (after PR #21 closed PRD-13 and #22 and #20 made main's CI green; `v1.0.0` is tagged on `32f6b66`). Commits: `366fc66` (T2, T3), `c7e8247` (T1, T4, T5), `8a3fa9b` (style), `a2c2c45` (fix found by the live drill), and the evidence commits.
**Reviewer:** the developer (repository owner): signed off in chat on 2026-12-17 and asked for the merge of PR #23 once green.
**Date:** 2026-12-16 (UTC); signed off 2026-12-17
**Outcome:** pass. T1–T5 are implemented and AC-1, AC-2 and AC-3 are checked below against unit, integration and live runs; CI is green on PR #23. Closed with `tools/progress.py done PRD-14` on the developer's sign-off; N69–N72 are accepted with it.

**Environment and test types.**
- Reference machine: Apple M4, 16 GiB, macOS, OrbStack (Docker 29.8.2, VM about 8 GiB), Node 26.13.1, JDK 21.
- **Live:** `make visual-drill` and the AC-3 checks ran against the real Compose stack (API, PostgreSQL, RabbitMQ, the Playwright worker serving chromium, firefox and webkit, the demo shop, the dashboard), built from this branch.
- **Integration (real PostgreSQL in Testcontainers, real HTTP on both ports):** `VisualApiTest`.
- **Unit:** `VisualDiffTest`, the `visual-diff` cases in `QualityRulesTest`, worker `snapshots.test.ts`, demo-shop `style.test.ts`.
- **Component, with a fake API (mocked):** web `visual.test.tsx`.
- **No new dependency** in the API, the worker, the shop or the web (ADR-008 lists the licences checked).

## Acceptance criteria with evidence

| Criterion | Pass? | Test ID(s) | Proof (file, test and observable behaviour) |
|---|---|---|---|
| AC-1 | Yes | VIS-003 | **Live:** `make visual-drill`, the unchanged shop, 3 cases × 3 engines. The first run's 9 `NO_BASELINE` captures were approved as baseline v1. Then **5 of 5 runs gave `MATCH×9` with 0 differing pixels each** (`raw/prd-14/visual-drill-1.txt`, runs `027467a1`, `28deb00d`, `1d221ab6`, `76260c59`, `73e372cd`). **Integration:** `vis003TheSameFixtureMatchesItsBaselineFiveTimesInARow`: 5 × `MATCH`, `NOT_NEEDED`, and no image stored for a match. **Unit:** `vis003…` in `VisualDiffTest`: identical images give 0 pixels; ±3 per channel noise on every pixel gives 0 at threshold 0.2; 60 stray pixels stay within 0.1 % and 65 do not. |
| AC-2 | Yes | VIS-001 | **Live:** the drill restarted the shop with `DEMO_SHOP_STYLE=regression`, which restyles the add-to-cart and place-order buttons (orange, wider). Checkout and product came out **`DIFF` on all three engines**: chromium 20,002 and 6,148 px, firefox 20,018 and 6,158 px, webkit 20,004 and 6,157 px, out of 921,600. Each has a diff image. The catalog page, which has neither button, stayed `MATCH` with 0 px. The dashboard shows it: [`media/visual-comparison.png`](../media/visual-comparison.png) has the baseline, current and diff panes, the slider at 60 % and the decision form; [`media/visual-queue.png`](../media/visual-queue.png) is the review queue. **Integration:** `vis001AButtonColourChangeFailsWithAVisibleDiff`: exactly 120 × 40 = 4,800 px, and the diff PNG red at the button, served with `image/png` and `nosniff`. **Unit:** `vis001…` (colour) and the wider button (layout): 1,600 px. |
| AC-3 | Yes | VIS-002, VIS-005 | **Permissioned (live):** approving with the `ci` token gives `403 "token ci lacks baseline:write"`; with no token, `401` (`raw/prd-14/ac3-live.txt`). **Audited (live):** 9 `VISUAL_BASELINE_APPROVED` and 1 `VISUAL_COMPARISON_REJECTED` rows, actor `admin`, the reason in the metadata. The rejected comparison left the baseline at v1, active. **Versioned (integration):** `vis002ApprovingAChangeAddsAVersionAndKeepsTheOldOne`: the versions list `[2, 1]` with active `[true, false]`, both images still served, and the new look matching afterwards. `vis002ACaptureComparedWithAReplacedBaselineCannotBeApproved`: a capture compared with v1 is `409 baseline-conflict` once v2 exists, and can still be rejected. `vis005ApprovalNeedsBaselineWriteAndAReason`: 401, 403 (with `policy:write` but not `baseline:write`), 400 for a blank reason, 200 for `admin`. `baselineBytesAreKnownToTheOrphanSweeperAndRowsAreImmutable`: the triggers refuse an edit, a delete and a second review. |

**PRD verification list:**
- **Golden-image E2E:** the live drill (AC-1, AC-2).
- **A browser-version mismatch test:** `vis006ABaselineFromAnotherBrowserVersionIsAVersionMismatch`. Identical pixels from browser `150.0.7810.0` against a `149.0.7795.2` baseline give `VERSION_MISMATCH`, `UNREVIEWED`, `diffPixels` 0. Approving it makes the new build the reference.
- **Authorisation tests:** `vis005…` and the live 401 and 403 above; the web page explains a 403 (`visual.test.tsx`).

**FR-5 (gate) live:** `GET /runs/c736cf92…/quality` on the restyled run gives `visual-diff` `FAIL`, `blocking: false`, `observed: 6`, the six DIFFs counted, and the overall outcome `PASS` (`raw/prd-14/ac3-live.txt`). Unit: the `vis004…` cases in `QualityRulesTest` (blocking only when the policy says so; `NO_BASELINE` listed but not counted; nothing measured without snapshots).

## Tasks completed

| Task | Commit(s) | Notes |
|---|---|---|
| T1 | `c7e8247` | [ADR-008](../decisions/ADR-008-visual-regression.md). The capture is in the spec; the API compares with the YIQ metric. The coefficients were checked against `playwright-core@1.65.1/lib/coreBundle.js`. Licences checked with `npm view`: pixelmatch 8.0.0 ISC, odiff-bin 4.5.1 MIT, pngjs 7.0.0 MIT, @playwright/test Apache-2.0; none is added. Decisions the PRD left open are N69–N72. |
| T2 | `366fc66`, `c7e8247` | V25: `visual_comparisons` and `visual_baselines`, with triggers, the active-per-key partial index and the `baseline:write` scope. The snapshot upload, the review API, the orphan sweeper knowing visual keys, and contracts §2.1, §3, §4, §6, §7 and §12, with the OpenAPI spec and TS types regenerated. |
| T3 | `366fc66`, `a2c2c45` | `VisualDiff` and `VisualImages`, which checks the header size before decoding. The thresholds come from `testgrid.visual.*` and are stored on every comparison. `a2c2c45` fixes what the first live drill found (below). |
| T4 | `c7e8247`, `8a3fa9b` | `/visual` (queue) and `/visual/{id}`: baseline, current and diff panes; a slider overlay on a native range input; approve or reject with a reason; the versions and the audit history. The policy page gets a `visualDiff.blocking` toggle, and the nav a link. |
| T5 | `366fc66`, `c7e8247`, `a2c2c45` | The `visual-smoke` suite (3 cases); `DEMO_SHOP_STYLE=regression`; `make visual-drill`; stable, noisy and real-change images in `VisualDiffTest`; the integration and component tests above. |

## Changed files

- `api/src/main/resources/db/migration/V25__visual.sql`: the two tables, their guards, the scope.
- `api/src/main/java/dev/testgrid/api/visual/*`: diff, decoding, capture (internal), review (public), repository, views, properties.
- `api/.../auth/ApiScope.java`, `ApiAccessPolicy.java`, `EnvTokenSeeder.java`, `token/CreateTokenRequest.java`: `baseline:write`, required for approve and reject, held by `ui`; personal tokens may name 7 scopes.
- `api/.../problem/ProblemType.java` (`baseline-conflict`), `RequestBodyLimitFilter.java` (the snapshot upload streams with its own limit), `artifact/ArtifactRepository.java` (the orphan sweeper knows visual keys).
- `api/.../quality/*`: the optional `visualDiff` policy field and the `visual-diff` rule, with its facts.
- `api/openapi.yaml`, `packages/contracts/src/api.ts`: regenerated (`make contracts`).
- `worker/suites/support/visual.ts`, `worker/suites/visual-smoke.spec.ts`, `worker/manifest/suites.json`: the capture and the suite.
- `worker/src/report.ts`, `attempt.ts`, `evidence.ts`, `snapshots.ts`, `api-client.ts`, `worker.ts`: reading the snapshots from the report and uploading them under the lease.
- `demo-shop/src/server/{config,app}.ts`, `demo-shop/src/client/styles.css`, `infra/compose/compose.yaml`: `DEMO_SHOP_STYLE`.
- `web/src/visual/*`, `web/src/api/{client,queries,types}.ts`, `web/src/app/{routes,AppShell}.tsx`, `web/src/quality/PolicyPage.tsx`: the dashboard.
- Tests: `VisualDiffTest`, `VisualApiTest`, `QualityRulesTest` (and the rule order in `QualityApiTest`), the manifest and shard tests (the new suite), every test `TRUNCATE` (the new tables); worker `snapshots.test.ts` and `manifest.test.ts`; `demo-shop/test/style.test.ts`; `web/src/visual/visual.test.tsx`.
- `scripts/visual-drill.sh`, `scripts/visual-shots.mjs`, `Makefile` (`visual-drill`).
- Docs: `docs/API_AND_DATA_CONTRACTS.md`, `docs/decisions/ADR-008-visual-regression.md` and its index row, `docs/CONFLICT_REGISTER.md` (N69–N72), `docs/SYSTEM_TEST_MATRIX.md` (VIS-002 to VIS-006), `docs/FEATURE_MATRIX.md`, `README.md`, `docs/media/visual-*.png`, this file and `docs/evidence/raw/prd-14/`.

## Actual executed commands and outputs

```text
$ ./mvnw -o test -Dtest='VisualApiTest,QualityRulesTest,QualityApiTest,VisualDiffTest'     (before the rename)
Tests run: 69, Failures: 0 — VisualDiffTest 11, VisualApiTest 12, QualityApiTest 13, QualityRulesTest incl. vis004 ×4
$ ./mvnw -o test -Dtest='VisualApiTest,InputValidationApiTest,ArtifactUploadTest'          (after a2c2c45)
Tests run: 29, Failures: 0, Errors: 0, Skipped: 0
$ ./mvnw -B test                                (full API suite, before the last three fixes below)
Tests run: 779, Failures: 3   → ManifestLoaderTest, ManifestSeedingTest, ShardBalanceFixturesTest counted
                                 the suites before visual-smoke existed; fixed in c7e8247, rerun green
$ pnpm --filter worker test         ℹ tests 196 → 203 with snapshots.test.ts; pass, fail 0
$ pnpm --filter demo-shop test      ℹ tests 47  ℹ pass 47  ℹ fail 0
$ pnpm --filter web exec vitest run  Test Files 34 passed (34)  Tests 360 passed (360)
$ pnpm --filter cli test            ℹ pass 40  ℹ fail 0
$ make contracts                    api/openapi.yaml, packages/contracts/src/api.ts regenerated; OpenApiSpecTest green
$ bash tools/vocab_check.sh         Canonical enum values (contracts §2.1): 103 · Non-canonical spellings: none · vocab_check OK
$ python3 tools/progress.py lint    lint OK: tracker matches PRD files

$ TESTGRID_WORKER_ENGINES=chromium,firefox,webkit make up      all services healthy
$ make visual-drill                                            (raw/prd-14/visual-drill-1.txt)
[1/3] first run: approve any capture without a baseline   9 × NO_BASELINE → approved, baseline v1 each
[2/3] 5 runs of the unchanged shop: every comparison must match (AC-1)
  run 1 027467a1…: MATCH×9   run 2 28deb00d…: MATCH×9   run 3 1d221ab6…: MATCH×9
  run 4 76260c59…: MATCH×9   run 5 73e372cd…: MATCH×9
[3/3] the shop restyled: the buttons must show up as a diff (AC-2, VIS-001)
  chromium visual-catalog MATCH 0 px · visual-checkout DIFF 20002 px · visual-product DIFF 6148 px
  firefox  visual-catalog MATCH 0 px · visual-checkout DIFF 20018 px · visual-product DIFF 6158 px
  webkit   visual-catalog MATCH 0 px · visual-checkout DIFF 20004 px · visual-product DIFF 6157 px
PASS  baseline matched 5 of 5 runs; the restyle is a DIFF; review it at http://127.0.0.1:3000/visual/ef1aa70c…
demo shop: DEMO_SHOP_STYLE=baseline
exit 0

$ (raw/prd-14/ac3-live.txt)
approve with the ci token → 403 {"detail":"token ci lacks baseline:write"} · no token → 401
reject with the admin token → REJECTED, reviewedBy admin, audit VISUAL_COMPARISON_REJECTED; baseline still v1, active
audit_events: VISUAL_BASELINE_APPROVED admin 9 · VISUAL_COMPARISON_REJECTED admin 1
visual_baselines: chromium/firefox/webkit, version 1, active, 3 each
visual_comparisons: MATCH NOT_NEEDED 48, images 0 (a match stores no bytes)
GET /runs/c736cf92…/quality → outcome PASS; visual-diff FAIL, blocking false, observed 6
```

```text
$ make check && make test      (on a2c2c45, the final code; raw/prd-14/check-and-test-summary.txt)
make check: prettier, eslint, tsc in every package and scripts, spotless:check and compile: clean
worker 203 pass · demo-shop 47 · cli 40 · chaos 15 · bench 15 · web 360 (34 files) · test-analyze 6 OK
api ./mvnw verify: 793 tests, 0 failures, 0 errors, 0 skipped (119 classes, surefire reports)
exit 0
```

## Negative / failure tests

- **A real bug found by the first live drill (`a2c2c45`).**
  - **What happened:** every catalog shot was lost on all three engines; 6 of 9 comparisons arrived (`raw/prd-14/visual-drill-0-64kb-bug.txt`). The worker logged `400 validation-failed` and, as designed, the runs still `PASSED`.
  - **Diagnosis:** a replay through the real controller in a temporary test gave `"request body exceeds 64 KB"`. The PRD-02 JSON body cap ran before the upload's own 5 MB streaming limit; the catalog shot is 72 KB, the others 21 and 31 KB. Every synthetic test image had been under 64 KB.
  - **Fix:** the cap now skips `/internal/v1/attempts/{id}/snapshots`, as it skips artifact uploads; the internal access filter still runs first.
  - **Regression test:** `aSnapshotLargerThanTheJsonBodyCapIsAccepted` uploads a random-pixel PNG asserted to be over 64 KB. The second drill passed.
- **A banned word in the vocabulary.** The review state was first called `PENDING`, which `tools/vocab_check.sh` bans as a synonym of `QUEUED`. It is now `UNREVIEWED` everywhere.
- **Leftovers from the bug run.** Six `NO_BASELINE` captures from the failed drill remain `UNREVIEWED` with `stale: true` ("baseline changed since" in the queue, visible in `visual-queue.png`). Approving one is `409`, as designed.
- **Upload checks** (`uploadsAreCheckedBeforeAnythingIsStored`): no lease token, an unknown parameter, a case key outside the claim, `name=../x`, a text body (`415`), a PNG header claiming 100000×100000 (`415`, never decoded), and a wrong lease. None leaves a row.
- **A size change** is a `DIFF` with no pixel count and no diff image. **A retried upload** is `200` with the same comparison.

## Security and threat check

- **Input restrictions:** the worker names a snapshot only with strict patterns (key syntax, `WxH`, a numeric version), and the case key must belong to the claimed suite revision. The file is checked like an evidence file: a regular file inside the output directory, opened with `O_NOFOLLOW`. The API checks the size (5 MB), the PNG signature, and the declared dimensions (at most 4096 px a side) before decoding, so a decompression bomb is refused cheaply. Clients still supply no URL, path or code (ADR-003).
- **Permissions:** approve and reject need `baseline:write`; every other new route is a `runs:read` GET. The scope check is in the one `ApiAccessPolicy` table. The `ui` token holds `baseline:write`, so the dashboard is still for a trusted network (ADR-007). The reason is trimmed, redacted and capped at 500 characters.
- **Integrity:** comparison facts and baseline versions are immutable in the database (triggers), and a review is written once. An approval locks the key and refuses a stale comparison.
- **Images** are served with `nosniff`, the artifact CSP (`default-src 'none'; img-src 'self'; sandbox`), `no-store` and same-origin CORP. The dashboard fetches them with its bearer token into `blob:` URLs, which its CSP already allowed, and revokes each URL when its pane unmounts.
- **Secrets:** no new secret. The drill and the screenshot script read the admin token from `.env` and send it only in a header; the logs and media show none.
- **New attack surface:** one internal upload route (internal port, service token, lease) and read and decision routes on the public API behind scopes. Nothing is published.

## Skipped or mocked tests

- **The web E2E (Playwright, `make dashboard-e2e`):** not extended. The pages are covered by component tests with a fake API and by the live screenshots. The keyboard path is a native `<input type="range">` and native buttons.
- **CI:** none skipped. PR #23 on `19fef83` (the code as reviewed): ci [50007445750](https://github.com/samsaturn007-git/TestGrid/actions/runs/50007445750), security [50007445787](https://github.com/samsaturn007-git/TestGrid/actions/runs/50007445787) (CodeQL on both languages, Trivy, gitleaks), testgrid-gate [50007445587](https://github.com/samsaturn007-git/TestGrid/actions/runs/50007445587): 9 of 9 checks green.

## Screenshots / demo / raw data links

- [`docs/media/visual-comparison.png`](../media/visual-comparison.png): the chromium checkout DIFF from the drill, with three panes, the slider at 60 % and the decision form.
- [`docs/media/visual-queue.png`](../media/visual-queue.png): the review queue after the drill.
- [`raw/prd-14/visual-drill-1.txt`](raw/prd-14/visual-drill-1.txt) (passing drill), [`raw/prd-14/visual-drill-0-64kb-bug.txt`](raw/prd-14/visual-drill-0-64kb-bug.txt) (the run that found the bug), [`raw/prd-14/ac3-live.txt`](raw/prd-14/ac3-live.txt).

## Known limitations and deferred improvements

- **Per browser build.** A Playwright upgrade makes every key `VERSION_MISMATCH` until it is re-approved. Deliberate, but a chore.
- **No retention for comparison images.** Only non-matching captures store bytes: after both drill runs the database held 69 comparisons, of which 21 kept a capture (the 48 matches kept none), plus a diff image for each of the 6 DIFFs. A bulk approve and a retention job would be the next steps.
- **One suite, one viewport per engine** (the Playwright device). Full-page shots, element masks and per-snapshot thresholds are not built.
- **Anti-aliasing is not excused** (N72). That is stricter than Playwright's default; fine inside one pinned image, but it would be noisy across operating systems, which is out of scope.
- **The quality evaluation is made once, when the run finishes.** Approving a diff later doesn't re-evaluate that run's gate.
- **Not equivalent** to Percy, Argos or Chromatic; no AI visual reasoning.

## Explain-back review (developer's own words)

To be answered by the developer, not by Claude:

1. The three most important engineering decisions in this PRD, and why. (Hints: why the spec never fails on a visual difference and the API decides instead; why an approval is refused when the active baseline changed since the capture; why the header's dimensions are checked before decoding.)
2. What happens if the API dies between storing a capture's bytes and recording its comparison? And if two reviewers approve two different captures of the same key at once?
3. What would you change for production? (Retention and bulk approval, baselines per OS and browser channel, masking dynamic regions, re-evaluating the gate after an approval, a separate reviewer role instead of the shared `ui` token.)

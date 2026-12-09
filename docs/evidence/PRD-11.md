# Evidence — PRD-11

**PRD:** `prds/PRD-11-adaptive-scheduler.md`  
**Branch / commits:** `prd-11/scheduler`, 42 commits on `main`. Tracker start `8481a98`; kickoff rulings `dc40d20`; T1 `c3f01ad`, `1a9cb83`, docs `935d327`; T2 `6b80cbd`, `877748c`, docs `0daa5d3`; T3 `808ce70`, `654fa45`, `e75cd0a`, docs `9c544ab`; T4 `c2e7f0a`, `7e7f28b`, docs `f3459f7`, `26eb629`; T5 `2311d1f`, `d9e8c49`, `20de3e1`, `daa8fad`, docs `e842ec7`, `9324daa`; T6 `611bdfc`, `ec94b19`, `564d1a5`, `4464a5c`, `0aacfad`, `4b82ef4`, `408443b`, `07069a1`; T7 `97fff3a`, `1d95a27`, `5c7b3ba`, docs `448debb`; tracker `cfdb914`, `0b1e268`, `fc5479e`, `eaea05c`, `0fb193c`, `56cf1ee`, `978823a` (T1–T7 checked). Not pushed yet.  
**Reviewer:** the developer (repository owner); review pending. `tools/progress.py done` has not been run.  
**Date:** 2026-12-10 (UTC)  
**Outcome:** pass. Every AC is checked below against tests that ran and the live benchmark (`bench/results/2026-12-09`, 130 executions, plus a 10-execution cold-browser re-run). One correction was found and made during T7: the benchmark's predictions came from `HISTORY`, not the manifest (`07069a1`, below).

**Environment and test types.**
- Reference machine: Apple M4 (10 cores), 16 GiB, macOS 27.2 (Darwin 27.2.0), OrbStack (Docker 29.8.2, VM 10 CPUs, 8 GiB), Node 26.13.1, JDK 21, Playwright 1.65.1.
- **One new dependency:** matplotlib 3.11.2 and its pinned wheels, only in `bench/.venv` (`bench/requirements.txt`, N58). jqwik was dropped (N60), and no TypeScript property library was added.
- **Live:** the benchmark ran against the local Compose stack. API tests ran against Testcontainers PostgreSQL and RabbitMQ. The worker's `--shard` split test runs real Playwright `--list`.
- **Mocked:** the web unit tests and the bench unit tests use fakes.
- **Pure (no database):** the property tests run on the scheduler classes and a discrete-time dispatch model.

## Acceptance criteria with evidence

| Criterion | Pass? | Test ID(s) | Proof (file, test and observable behaviour) |
|---|---|---|---|
| AC-1 | Yes | SCHED-001 | **Live:** every trial compared each case's final status across that trial's strategies. In `bench/results/2026-12-09/cases.csv` (1,635 rows), 675 comparisons were made and **0 differ** (RESULTS.md, Checks). That covers FIFO vs LPT_AGING at caps 1–3 on three mixtures, and `NONE` / `PLAYWRIGHT_NATIVE` / `DURATION_BALANCED` at 2 and 3 shards on `synthetic-duration` and the observed `catalog-regression`. 0 measured targets failed. **API:** `ShardingApiTest.durationBalancedWritesOneTargetPerShardWithEveryCaseOncePerEngine` and `rerunAllOfAShardedRunKeepsTheShardsAndTheirCases`. |
| AC-2 | Yes | (FR-2, validator I1–I9) | **Live:** the PRD-10 validator checked I1–I9, a superset of I1–I5, around every benchmark execution. All 130 lines of `bench/results/2026-12-09/invariants.jsonl` and all 10 of the cold re-run's show every invariant `ok: true`; that is 1,170 checks, 0 violated. The policy does change the order: under LPT_AGING the median queue wait rose 11–48 s in every mixed-duration pair. **API, both policies** (`DispatchPolicyInvariantsTest`, parameterised over FIFO and LPT_AGING): the cap and the outbox hold through random claims and completions; concurrent ticks never spend more than the cap; an expired lease is retried with a new generation and keeps its `queued_at`; a locked pick keeps its slot rather than promoting a worse-ranked target. `SchedulerPropertiesTest.noTickReleasesATargetWhileABetterRankedOneWaits` checks for priority inversion. |
| AC-3 | Yes | SCHED-002 | **Bound:** `ARCHITECTURE.md` §3 derives `Δ_x = (P_MAX − p_x)/w` and `W_x ≤ τ + (R_x + Σ_{S_x}(d_j + τ))/c`. **Properties:** `SchedulerPropertiesTest` (seeded, shrinking, N60):<br>• `withNoHistoryThePredictionIsDeterministic`: the same prediction whatever the case order or map type;<br>• `withNoHistoryNoTargetWaitsLongerThanTheBound` and `noTargetWaitsLongerThanTheBoundAndTheCapHolds`;<br>• `theOrderOfWaitingTargetsNeverChangesAsTheyWait`: the key is time-invariant.<br>**Mutation check (T3):** the properties were run against planted bugs (aging sign flipped, weight ignored, tie-break reversed, τ term dropped, a max-heap in LPT), and each was caught. **Fallback API:** `DurationModelTest`, `DurationApiTest`. `PUT /scheduler` with LPT_AGING and weight 0 is `400` (`SchedulerApiTest`, V21 CHECK). |
| AC-4 | Yes | SHD-001, SHD-002 | **SHD-001:**<br>• `ShardPlannerTest.everyCaseIsInExactlyOneShardInManifestOrder` (property);<br>• `ShardingApiTest.durationBalancedWritesOneTargetPerShardWithEveryCaseOncePerEngine`: `target_case_assignments` is write-once (V22 trigger);<br>• the worker refuses a split mismatch with `INFRA_ERROR`/`CONFIG` (`aNativeShardIsClaimedWithPlaywrightsSplitAndMustReportExactlyIt`, `worker/test/shard-split.test.ts` with real Playwright).<br>**SHD-002:** `ShardBalanceFixturesTest.balancedIsNeverWiderThanRoundRobinOnTheManifestSuites` covers all 9 suite × shard-count combinations; `onTheSyntheticMixBalancedIsStrictlyTighter`. Also `lptIsWithinGrahamsListSchedulingBound` and `lptIsWithinFourThirdsOfOptimalOnSmallSuites` (brute force).<br>**Live:** on `synthetic-duration` at 3 shards, the real makespan was 41.0 s balanced vs 70.0 s with Playwright's split. The run page's shard view shows the cause from that run's own predictions: 22.5 s / 1 min 09 s / 27.4 s. |
| AC-5 | Yes | (FR-6, FR-7) | `bench/results/2026-12-09/` holds the raw runs: `runs.csv` with the SYSTEM_TEST_MATRIX fields, `cases.csv`, `invariants.jsonl` and `environment.json`. `docs/benchmarks/RESULTS.md` (generated by `bench/analyze.py`, `make bench-analyze`) has the environment block, median, IQR and p95 per cell, paired differences with sign tests, the cold-vs-warm cell, 6 box plots, and "Where it didn't help". `bench/README.md` has a section "Where it is neutral or worse": LPT_AGING's longer waits, no effect at cap 1 or on all-equal, no gain from balancing on `catalog-regression`, and aging not exercised. |

## Tasks completed

| Task | Commit(s) | Notes |
|---|---|---|
| T1 | `c3f01ad`, `1a9cb83`, `935d327` | `duration_stats` (V20) rolled up in each completion transaction (p50/p90 of the last 10 or fewer `PASSED` durations); a target prediction with its `PredictionSource` (N57); the `Scheduler` interface in the dispatcher, FIFO first. |
| T2 | `6b80cbd`, `877748c`, `0daa5d3` | `LptAgingScheduler` (heapify then poll `free` times, over a window of 500 or fewer); `GET`/`PUT /scheduler` (local only, reason required, audited, nudges the dispatcher; N54); V21; the bound derived in ARCHITECTURE §3. |
| T3 | `808ce70`, `654fa45`, `e75cd0a`, `9c544ab` | `PropertyCheck` on plain JUnit (N60); `DispatchModel`; ordering, time invariance, the bound with τ, priority inversion, SCHED-002; cap, lease and generation invariants under both policies. |
| T4 | `c2e7f0a`, `7e7f28b`, `f3459f7`, `26eb629` | `ShardPlanner` (Playwright's contiguous split, verified with `--list --shard`; greedy LPT on a min-heap); V22 write-once assignments; the claim's `shard`; the worker's `--shard` and grep, refusing a mismatch; `FAILED_CASES` reruns (N56, N61). |
| T5 | `2311d1f`, `d9e8c49`, `20de3e1`, `daa8fad`, `e842ec7`, `9324daa` | `/__fixture/slow`; the manifest's `playwrightWorkers` and `durationClass` (N62); a seeded workload generator checked to regenerate byte for byte; the runner (matched trials, alternating order, I1–I9 around each execution, the PRD CSV); one quick live run. |
| T6 | `611bdfc`, `ec94b19`, `564d1a5`, `4464a5c`, `0aacfad`, `4b82ef4`, `408443b`, `07069a1` | The full benchmark (130 executions), the cold re-run, `analyze.py`, RESULTS.md with its verdict, N59 closed. The first full attempt froze when the lid closed on battery; it is archived, and the runner now refuses a full run on battery. |
| T7 | `97fff3a`, `1d95a27`, `5c7b3ba`, `448debb` | The scheduler card on `/workers`; shard and prediction labels in the matrix; "not in this shard" cells; the Shards section; `/benchmarks` computed in the browser from the committed CSV. |

## Changed files

- **API:**
  - `dispatch/` (`Scheduler`, `FifoScheduler`, `LptAgingScheduler`, `SchedulerController`, `SchedulerService`, `SchedulerView`, `SchedulerUpdateRequest`, `SchedulerSettingsRepository`, `Dispatcher`, `DispatchRepository`);
  - `duration/` (`DurationModel`, `DurationProperties`, `DurationStatsRepository`, `TargetPrediction`);
  - `run/` (`ShardPlanner`, `RunCreationService`, `RunRepository`, `RunResponse`, `RerunService`, `RerunRequest`);
  - `internal/` (`AttemptRepository`, `AttemptService`, `WorkerApi`);
  - `domain/` (`PredictionSource`, `SchedulerPolicy`);
  - `manifest/` (`ManifestSeeder`, `SuiteManifest`);
  - `compare/RunComparisonService`.
- **Migrations:** `V20__duration_stats.sql`, `V21__lpt_aging.sql`, `V22__sharding.sql`.
- **API tests:** `SchedulerPropertiesTest`, `DispatchPolicyInvariantsTest`, `DispatchModel`, `LptAgingSchedulerTest`, `FifoSchedulerTest`, `SchedulerApiTest`, `DurationModelTest`, `DurationApiTest`, `ShardPlannerTest`, `ShardBalanceFixturesTest`, `ShardingApiTest`, `support/PropertyCheck` and its test. Existing manifest, run and dispatch tests were updated for the new suites and fields.
- **Contracts:** `api/openapi.yaml`, `packages/contracts/src/api.ts` (regenerated), `packages/contracts/schema/suite-manifest.schema.json`.
- **Worker:** `claim.ts`, `playwright-args.ts`, `report.ts`, `attempt.ts`, `manifest.ts`, with tests including `shard-split.test.ts`; `worker/manifest/suites.json`; the generated `worker/suites/synthetic/*.spec.ts`.
- **Demo shop:** `demo-shop/src/server/app.ts`, which adds `/__fixture/slow`.
- **Benchmark:**
  - `bench/` (`src/{prng,workload,api,metrics,run}.ts`, `test/`, `analyze.py`, `test_analyze.py`, `requirements.txt`, `workloads/seed-42.json`, `README.md`);
  - `bench/results/2026-12-09/` and `bench/results/2026-12-10-cold/`.
- **Web:** `web/src/scheduler/*`, `web/src/bench/*`, `web/src/runs/detail/{ShardView.tsx,ShardView.test.tsx,BrowserMatrix.tsx,model.ts,RunDetailPage.tsx}`, `web/src/pages/WorkersPage.tsx`, `web/src/app/{routes.tsx,AppShell.tsx}`, `web/src/api/*`, `web/src/test/api.ts`, `web/e2e/a11y.spec.ts`, `web/Dockerfile` (copies `runs.csv` into the build).
- **Build:** `Makefile` (`bench`, `bench-quick`, `bench-workload[-check]`, `bench-setup`, `bench-analyze`, `test-analyze`), `pnpm-workspace.yaml`, `.gitignore`, `.prettierignore`, `eslint.config.mjs`.
- **Docs:**
  - `docs/ARCHITECTURE.md` (§3 bound and tests, §7 sharding);
  - `docs/API_AND_DATA_CONTRACTS.md` (enums, tables, `/scheduler`, target fields, the claim's `shard`, the manifest fields, the dashboard);
  - `docs/CONFLICT_REGISTER.md` (N54–N62);
  - `docs/SECURITY_AND_TEST_STRATEGY.md`, `docs/VERSIONS.md`;
  - `docs/benchmarks/RESULTS.md` and `img/`;
  - `docs/evidence/raw/prd-11/`;
  - this file.

## Actual executed commands and outputs

```text
$ make bench SEED=42      (2026-12-09 23:04 → 2026-12-10 01:13 IST, on AC power; exit 0)
benchmark → bench/results/2026-12-09
…
B-synthetic-duration-t5 PLAYWRIGHT_NATIVE-3: makespan 70000 ms, median wait 18.255859375 ms, utilization 57.7 %, failures 0
B-synthetic-duration-t5 DURATION_BALANCED-3: makespan 40982 ms, median wait 12.511962890625 ms, utilization 98.3 %, failures 0
…
B-observed-catalog-regression-t5 DURATION_BALANCED-3: makespan 1886 ms, median wait 10.333984375 ms, utilization 92.4 %, failures 0
(full log: docs/evidence/raw/prd-11/bench-full-2026-12-09.txt)

$ make bench SEED=42 BENCH_ARGS="--experiment A --caps 2 --mixtures heavy-tailed --browser-state cold --out bench/results/2026-12-10-cold"
A-cap2-heavy-tailed-t1 FIFO: makespan 40601 ms, median wait 9718.64404296875 ms, utilization 95.4 %, failures 0
A-cap2-heavy-tailed-t1 LPT_AGING: makespan 38629 ms, median wait 30958.19287109375 ms, utilization 99.6 %, failures 0
… (10 executions, exit 0; docs/evidence/raw/prd-11/bench-cold-2026-12-10.txt)

$ grep -o '"ok":[a-z]*' bench/results/2026-12-09/invariants.jsonl | sort | uniq -c
1170 "ok":true

$ make bench-analyze RESULTS_DIR=bench/results/2026-12-09 COLD_DIR=bench/results/2026-12-10-cold
bench/.venv/bin/python bench/analyze.py bench/results/2026-12-09 --cold bench/results/2026-12-10-cold
wrote /Users/…/PROJGRID/docs/benchmarks/RESULTS.md from /Users/…/PROJGRID/bench/results/2026-12-09
  (generated: SCHED-001 675 compared, 0 differ; AC-2 130 executions, 0 violated; 0 failures)

$ cd api && ./mvnw -B test -Dtest='SchedulerPropertiesTest,DispatchPolicyInvariantsTest,LptAgingSchedulerTest,FifoSchedulerTest,SchedulerApiTest,DurationModelTest,DurationApiTest,ShardPlannerTest,ShardBalanceFixturesTest,ShardingApiTest,PropertyCheckTest'      (2026-12-10)
[INFO] Tests run: 6, Failures: 0, Errors: 0, Skipped: 0 … SchedulerPropertiesTest
[INFO] Tests run: 8, Failures: 0, Errors: 0, Skipped: 0 … DispatchPolicyInvariantsTest
[INFO] Tests run: 8, Failures: 0, Errors: 0, Skipped: 0 … LptAgingSchedulerTest
[INFO] Tests run: 2, Failures: 0, Errors: 0, Skipped: 0 … FifoSchedulerTest
[INFO] Tests run: 5, Failures: 0, Errors: 0, Skipped: 0 … SchedulerApiTest
[INFO] Tests run: 4, Failures: 0, Errors: 0, Skipped: 0 … DurationApiTest
[INFO] Tests run: 8, Failures: 0, Errors: 0, Skipped: 0 … ShardingApiTest
[INFO] Tests run: 3, Failures: 0, Errors: 0, Skipped: 0 … PropertyCheckTest
[INFO] Tests run: 2, Failures: 0, Errors: 0, Skipped: 0 … ShardBalanceFixturesTest
[INFO] Tests run: 7, Failures: 0, Errors: 0, Skipped: 0 … ShardPlannerTest
[INFO] Tests run: 4, Failures: 0, Errors: 0, Skipped: 0 … DurationModelTest
[INFO] Tests run: 57, Failures: 0, Errors: 0, Skipped: 0
[INFO] BUILD SUCCESS

$ make test               (2026-12-10, after T6; exit 0)
api (surefire reports): tests 735, failures 0, errors 0, skipped 0 (111 classes)
worker 186/186, demo-shop 44/44, cli 40/40, chaos 15/15, bench 15/15 passed; test-analyze: Ran 6 tests … OK

$ cd worker && node --test test/shard-split.test.ts
✔ Playwright --shard split (N56)
ℹ tests 23   ℹ pass 23   ℹ fail 0

$ make bench-workload-check
the synthetic workload regenerates byte for byte from seed 42        (exit 0)

$ cd web && pnpm exec vitest run        (after T7)
 Test Files  30 passed (30)
      Tests  342 passed (342)

$ make dashboard-e2e      (after T7; exit 0)
  ✓ axe, dark theme › workers, with the PRD-11 scheduler panel
  ✓ axe, dark theme › PRD-11: benchmarks, both metrics
  ✓ axe, light theme › workers, with the PRD-11 scheduler panel
  ✓ axe, light theme › PRD-11: benchmarks, both metrics
  26 passed (2.3m)

$ make check              (after T7; exit 0)
$ bash tools/vocab_check.sh
vocab_check OK
$ gitleaks git --log-opts="main..HEAD"
42 commits scanned. no leaks found
```

## Negative / failure tests

- **LPT_AGING with an aging weight of 0:**
  - API: `400` (`SchedulerApiTest`), and a CHECK constraint in V21.
  - Web: the form explains why and won't send (`SchedulerPanel.test.tsx`).
- **`PUT /scheduler` outside the local profile, or with any token:** `403 forbidden` (`SchedulerSettingsTest`, `ApiTokenApiTest` with the CI token). The web form shows the API's refusal as is.
- **Invalid sharding:**
  - An unknown mode, `shards` outside 1–4, `NONE` with more than one shard, or sharding a BrowserStack target: each is `400` and creates nothing (`ShardingApiTest.invalidShardingIs400AndCreatesNothing`, N61).
  - More shards than cases: refused by the planner (`ShardPlannerTest.moreShardsThanCasesIsRefused`). The API checks it first and answers `400` (`RunCreationService`), but no API test covers that path.
- **A worker whose Playwright split differs from the API's assignment:** `INFRA_ERROR`/`CONFIG`, never a silent extra or missing case (`ShardingApiTest`, `worker/test/attempt.test.ts`, `shard-split.test.ts`).
- **`FAILED_CASES` on a run with nothing failed:** `422 invalid-rerun`. On a target that never reported results, it reruns every case of that target.
- **`/__fixture/slow` with a bad or missing class:** `400`. It only waits; it never takes a duration from the request.
- **The property harness itself:** `PropertyCheckTest` checks that a failing property shrinks to its smallest counterexample and reports the seed. The planted scheduler bugs in AC-3 were each caught.
- **Unplanned: the host slept mid-benchmark (2026-12-08).**
  - What happened: the lid closed on battery at 32 %. Docker froze, and the run timed out after 5 executions.
  - Evidence: `docs/evidence/raw/prd-11/aborted-2026-12-08/` (log, CSVs, `pmset` sleep record).
  - Fix: the runner now refuses a full run on battery (`564d1a5`), and the rerun on AC power completed.
- **Unplanned: a stale worker registry (T5 quick run).** `ACTIVE` rows of workers that had stopped made the runner think it had slots, and the gate runs timed out. The runner now counts the running worker containers and the workers seen in the last 15 s.

## Security and threat check

- **Input restrictions checked:**
  - `PUT /scheduler` takes an enum, two bounded numbers and a redacted reason (1–500 characters), parsed strictly.
  - Sharding takes an enum and an integer 1–4.
  - The worker's `--shard`, `--grep` and `--workers` arguments are built only from the claim's assignment and the manifest, as a typed argv, never a shell string. No client-supplied URL, regex or Playwright flag (ADR-003).
  - The benchmark page reads a file baked into the image at build time and calls no API.
- **Secret or artifact leak scan:**
  - `gitleaks git` over the 42 PRD-11 commits found no leaks.
  - A grep of `bench/results`, `docs/benchmarks` and `docs/evidence/raw/prd-11` for token, key and Bearer patterns found nothing.
  - The benchmark logs contain only Compose output and per-execution summaries. The one hit for "token" in them is the design-tokens file being copied during the image build.
- **New attack surface introduced, and its mitigation:**
  - **`PUT /scheduler` can change the global cap and the dispatch order.** Mitigation: local profile only, `403` for every token (no PRD-08 scope grants it, N54), a reason required, and every change audited (`SCHEDULER_CHANGED`, with from/to and versions).
  - **A sharded run multiplies targets.** Mitigation: at most 4 shards, LOCAL targets only, so a BrowserStack budget can't be multiplied (N61).
  - **`/__fixture/slow` holds a connection for up to 30 s.** Mitigation: it is part of the demo shop's fixture surface, it accepts only the four classes, and nothing else from the request.

## Skipped or mocked tests

- **Web unit tests** (342, 21 new) and **bench unit tests** (15) use fakes and are labelled as mocked in their files.
- **The scheduler form's `PUT` was not exercised live from the browser.**
  - Why: applying it would change the live stack's settings and write an audit row, and the benchmark runner already changes and restores them through the same API every execution (`version` 72 by the end of the run).
  - What covers it: the component tests (mocked) and `SchedulerApiTest` (live API with Testcontainers).
  - Checked live: the card's `GET`, in the browser and in the axe run.
- **The verification plan said "jqwik" and "fast-check"; neither is used.**
  - jqwik is replaced by `PropertyCheck` (N60).
  - Bin-packing runs in the Java API, so its property tests are Java too (N58).
- **Statistics:** 5 trials per cell (N59). A sign test over 5 pairs can't go below p = 0.0625, so RESULTS.md reports direction and size, not significance.

## Screenshots / demo / raw data links

- **Raw benchmark data:**
  - `bench/results/2026-12-09/{runs.csv,cases.csv,invariants.jsonl,environment.json}`;
  - `bench/results/2026-12-10-cold/` (the same files, for the cold re-run).
- **Generated results:** `docs/benchmarks/RESULTS.md`, and `docs/benchmarks/img/{A-makespan,A-median_wait,B-makespan,B-observed-makespan,cold-A-makespan,cold-A-median_wait}.png`.
- **Run logs:** `docs/evidence/raw/prd-11/bench-full-2026-12-09.txt`, `bench-cold-2026-12-10.txt`, `t5-bench-quick/`, `aborted-2026-12-08/`.
- **Demo:**
  - `/benchmarks` in the dashboard: the box-plot story is the uniform and heavy-tailed tables vs all-equal, where the two policies tie.
  - `/workers`: the scheduler card.
  - A sharded run's page, for example `PLAYWRIGHT_NATIVE-3` run `38ddbed2` on the local stack (local data, not committed).

## Known limitations and deferred improvements

- **Correction made in T7:** RESULTS.md first said the shards were planned from the manifest's class durations. Reading every benchmark run back from `GET /runs/{id}` showed otherwise:
  - All targets were planned from `HISTORY`, because the T5 check run had already given these suite revisions a history.
  - The exception is the first `catalog-regression` `NONE` run, which was `DEFAULT`; with one unsharded target that changes nothing.
  - Fixed in `07069a1`. `runs.csv` doesn't record the prediction source; a future runner should.
- **Aging is not exercised by the benchmark.** All 12 runs are queued together, so LPT_AGING orders like plain longest-first. The bound is covered by the property tests only. A workload with staggered arrivals would measure it.
- **One machine, synthetic sleeps, near-perfect predictions.** Real suites predict worse, and LPT's gains shrink with them. Nothing here supports a claim about cloud scale.
- **`FIFO` stays the default.** LPT_AGING's 3–8 % shorter makespan at caps 2–3 cost 11–48 s more median wait in every mixed pair.
- **The web shard view is read-only, and the new-run dialog has no sharding control.** Sharded runs are created through the API or CLI.
- **Outstanding from earlier PRDs:** the developer's explain-backs for PRD-08, PRD-09 and PRD-10 are still owed, and so is the PRD-09 live BrowserStack retry.

## Explain-back review (developer's own words)

The PRD is done only when the developer can explain LPT, aging, bin-packing and their complexity without AI. This section is for the developer to fill in; Claude has not answered it.

### Quiz (answer without notes)

1. LPT_AGING ranks by `predicted + w × wait`. Why is that the same order as the time-invariant key `a − p/w`, and why does that matter for the implementation?
2. Derive `Δ_x = (P_MAX − p_x)/w`. With `P_MAX` = 30 s and `w` = 0.5, what can still overtake a 1 s target, and what can't?
3. What does the dispatcher do per tick, and what is its complexity in the window size n and the free slots k? Why heapify instead of sorting?
4. A picked target turns out to be locked by another transaction. Why does its slot stay empty for that tick instead of going to the next-ranked target?
5. Duration-balanced sharding is greedy LPT onto a min-heap. Walk through it on cases of 30, 12, 12, 4, 1, 1 s into 3 shards. What is Graham's bound, and why is it 4/3 − 1/(3m) for LPT?
6. Why did Playwright's own split take 70 s at 3 shards but 62 s at 2? What in the manifest order caused it?
7. The benchmark shows LPT_AGING shortening the makespan but lengthening the median wait. Explain both effects, and say which one a developer waiting for their own run feels.
8. Why are the trials paired and the strategy order alternated? Why can't a 5-trial sign test show p < 0.05?
9. Why do the predictions come from `HISTORY` in the benchmark, and why would `MANIFEST` or `DEFAULT` predictions make LPT and balancing look worse on a real suite?

Then, in your own words:

1. The three most important engineering decisions in this PRD, and why.
2. What happens if the main operation fails halfway through (a sharded run's worker dies mid-shard, or the API restarts between writing a target and its case assignments)?
3. What would you change for production?

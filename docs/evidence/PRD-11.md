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

The PRD is done only when the developer can explain LPT, aging, bin-packing and their complexity without AI. At the developer's request (2026-12-10), Claude reviewed this file and wrote the answers below on their behalf. **The developer's own explain-back is still owed**, best done by answering the quiz without notes and comparing.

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

### Claude's answers (on the developer's behalf)

**Quiz answers.**

1. **Why `predicted + w × wait` is a fixed key.**
   - A waiting target's effective priority is `p + w(t − a)`, which is `w·t + (p − w·a)`.
   - Every waiting target shares the `w·t` term, so comparing two of them, t cancels out. Ranking by the largest effective priority is the same as ranking by the smallest `a − p/w`, a key that never changes while targets wait.
   - What that buys:
     - The order of two waiting targets can never flip, so a target never loses its place by waiting.
     - Each tick can rank from stored values alone, with no clock reading, so every tick ranks the same way.
     - The overtaking argument and the bound follow directly from the key.
   - It needs `w > 0`. With `w = 0` there is no key at all, and a stream of long targets can starve a short one. That is why V21 has a CHECK and `PUT` answers `400`.
2. **Deriving Δ.**
   - j goes before x only if `a_j − p_j/w ≤ a_x − p_x/w`, that is `a_j ≤ a_x + (p_j − p_x)/w`. That is largest when `p_j = P_MAX`, so nothing that arrives later than `a_x + (P_MAX − p_x)/w` goes first.
   - Example, a 1 s target with `w` = 0.5 and `P_MAX` = 30 s: Δ = 29/0.5 = 58 s.
     - A 30 s target can overtake it if it arrives up to 58 s later.
     - A 12 s target, up to 22 s later.
     - A 4 s target, up to 6 s later.
     - Another 1 s target can never overtake it, nor can anything that arrives more than 58 s later.
   - An older target goes first unless x's longer prediction outweighs that target's head start.
3. **One dispatcher tick and its cost.**
   - Each tick reads up to n ≤ 500 of the oldest waiting targets, builds a heap from them in O(n) (`new PriorityQueue<>(collection)` heapifies), and polls the top k = free slots in O(k log n). That is O(n + k log n) per tick, within the PRD's O(n log n) + O(k log n).
   - Why a heap and not a sort: k is at most the cap (64) and usually 1–3, so a full O(n log n) sort would order 500 targets to use a handful.
   - In practice the database read is the real cost, not the ranking.
4. **Why a locked pick's slot stays empty.**
   - The pick is locked because a claim, the reaper or a cancel holds its row (`SKIP LOCKED`).
   - Giving its slot to the next-ranked target would let a worse-ranked target overtake, which is a priority inversion. It would also break the bound, which assumes only targets in `S_x` start before x.
   - The lock lasts a moment, and the next tick, which every completion triggers, picks the right target. The cost is one slot idle for one tick, which the τ term already covers.
5. **LPT on 30, 12, 12, 4, 1, 1 s into 3 shards.**
   - Longest first, each case onto the lightest shard (ties go to fewer cases, then the lower index):
     - 30 → A;
     - 12 → B;
     - 12 → C;
     - 4 → B (tied with C at 12; B has the lower index), so B is 16;
     - 1 → C, so C is 13;
     - 1 → C (13 < 16), so C is 14.
   - Loads 30 / 16 / 14, makespan 30 s. That is optimal, since the 30 s case alone needs 30 s.
   - **Graham's bound for LPT:** makespan ≤ (4/3 − 1/(3m))·OPT, where OPT is the best possible makespan.
   - Why: let p be the case that finishes last. When it was placed its shard was the lightest, so that shard held at most (total − p)/m ≤ OPT − p/m. The makespan is therefore at most OPT + p(1 − 1/m). If p > OPT/3, every shard gets at most two cases, and for that case LPT is optimal. Otherwise p ≤ OPT/3, which gives the bound. For m = 3 that is 11/9 ≈ 1.22.
6. **Playwright's split at 3 vs 2 shards.**
   - Playwright cuts the manifest order into contiguous slices of equal count, ignoring durations.
   - With 3 shards (5/5/5), the class times are 22 s, 69 s and 27 s: the middle slice holds both XL cases, so the run took about 70 s.
   - With 2 shards (8/7), they are 57 s and 61 s: the two XL cases fall in different halves, so about 62 s.
   - The extra shard made it slower purely because of where the cut fell.
7. **Shorter makespan, longer median wait.**
   - Makespan: starting the long runs first means the batch doesn't end with a long run that started late. The short runs fill in around the long ones.
   - Median wait: most runs are short (7 of 12 are S in the heavy-tailed mix), and longest-first puts them behind the long ones, so the typical run waits longer.
   - A developer waiting for their own run, which is probably short, feels the median wait. A pipeline waiting for the whole batch feels the makespan. That is why FIFO stays the default.
8. **Paired trials, alternating order, and the sign test.**
   - Each trial runs every strategy back to back on the same machine state. Drift such as heat, the page cache or background load then hits both strategies alike and cancels in the difference.
   - Alternating the order cancels any advantage of going first or second.
   - Under the null hypothesis each pair is better or worse with probability ½. The most extreme result, 5 of 5, has a two-sided probability of 2 × (½)⁵ = 0.0625, so 5 pairs can never get below 0.05.
9. **Why HISTORY, and what weaker predictions would do.**
   - The T5 check run (2026-12-07), and then each benchmark execution, left passed durations in `duration_stats` for those suite revisions. Every later target was therefore predicted from the p50 of its cases' recent durations, which includes the browser overhead.
   - On a real suite, `MANIFEST` estimates are guesses and `DEFAULT` is one constant for every case.
     - Wrong predictions mean LPT orders the wrong runs first and balancing packs the wrong bins.
     - With all-equal predictions, LPT_AGING orders by arrival time, which is FIFO, and balancing just evens out case counts.
   - So the gains shrink as predictions get worse, and these benchmark numbers are an upper bound.

**In Claude's words.**

1. **The three most important decisions.**
   - **Aging as a fixed key, with `w > 0` enforced.** It makes the order independent of time, so ranking needs no clock reading, and it turns starvation into a bound that can be computed (ARCHITECTURE §3). The property tests check that bound, not a hand-picked example, and planted bugs prove they would catch a mistake.
   - **Exact, recorded case assignments.** Every shard's cases are written once with the target. `PLAYWRIGHT_NATIVE` is Playwright's own split, reproduced and then checked against Playwright itself. The worker refuses a mismatch instead of running a different set. So no case is ever lost or run twice, and SCHED-001 holds by construction rather than by luck.
   - **An honest benchmark.** Matched, alternating trials; the invariants checked around every execution; raw CSVs committed and analysed by a script; and the negative results reported (longer waits, no gain at cap 1, nothing from balancing on the real suite). FIFO stays the default because the data says so. When the prediction source turned out to be stated wrongly, it was corrected.
2. **Failing halfway.**
   - **A worker dies mid-shard:** each shard is an ordinary target with its own lease.
     - The reaper abandons the attempt, and a retry claims the same shard with the same write-once assignment.
     - The other shards are unaffected, and the run's status comes from all of them.
     - A Playwright split that doesn't match the assignment ends as `INFRA_ERROR` / `CONFIG`, never as a silent gap.
   - **The API restarts between writing a target and its assignments:** that can't leave half a run. Run creation is one `@Transactional` method that inserts the run, every target and every case assignment together, so a crash commits all or nothing. The client's idempotency key makes its retry safe.
   - **The benchmark runner dies mid-run:** the CSV rows already written stay, the runs it started finish as ordinary runs, and the next run starts by checking the invariants.
3. **For production.**
   - **Test aging for real:** a workload whose runs arrive over time, so aging is measured and not just proved.
   - **Watch prediction quality:** record the prediction source in the benchmark output, and track how far predictions miss actual durations.
   - **Pack with p90, not p50,** when predictions vary a lot from run to run.
   - **Fairness across projects:** a weight or quota per project before LPT ranking.
   - **Choose the shard count automatically** from the predicted total and the free slots.
   - **Consider work-stealing** in place of fixed shards, for suites whose predictions are poor.
   - **Benchmark on CI hardware** with more trials, so differences can be shown to be significant.

## Close-out (2026-12-10)

At the developer's request ("Watch CI and merge when green and also review evidence and answers to the explain quiz also and mark prd 11 as done", 2026-12-10), Claude did the review steps on their behalf:

- **Evidence review:** the AC table, the commands and the negative tests were re-checked against the code. One claim was corrected before this close-out: the API's `400` for more shards than cases is tested at the planner, not through the API.
- **Explain-back:** written above by Claude, so the developer's own explain-back is still owed.
- **Rulings:** N54–N62 are all accepted and closed (`docs/CONFLICT_REGISTER.md`). N57 and N58 were closed at this close-out, since T7 and T6 finished their work.
- **`python3 tools/progress.py done PRD-11 --evidence docs/evidence/PRD-11.md`:** run after this file was committed. PR #15 merges once its final head passes CI.

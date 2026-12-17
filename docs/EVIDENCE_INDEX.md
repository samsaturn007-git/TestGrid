# Evidence index (PRD-13 FR-3)

Every claim in the README, the interview kit and the release notes points to one of these files. Raw data is committed exactly as the tools wrote it. Each summary names the command that produced it and the commit it ran at.

Labels used below: **live** means it ran against the real Compose stack or real browsers; **mocked** means a test double stood in for an external service (only BrowserStack's API, PRD-09).

## Headline numbers and where they come from

| Claim | Number | Source |
|---|---|---|
| Chaos drills | 10 drills × 10 repeats, **100 of 100 passed**, invariants I1–I9 held after every one | [`chaos/2026-12-07/scoreboard.md`](evidence/chaos/2026-12-07/scoreboard.md), raw [`results.json`](evidence/chaos/2026-12-07/results.json) |
| Recovery after a worker is killed mid-test (D2) | median **78.4 s**, max 78.7 s, from fault to the run finishing | same scoreboard |
| Failure classifier, label right after each run | **104 of 108** occurrences correct | [`data/failure-eval.md`](evidence/data/failure-eval.md), raw [`failure-eval.csv`](evidence/data/failure-eval.csv) |
| Failure classifier, final label | **107 of 108** correct | same |
| Duration-balanced sharding, synthetic suite, 3 shards | makespan **120.0 s → 41.0 s** (−65.8 %), faster in 5 of 5 matched pairs | [`benchmarks/RESULTS.md`](benchmarks/RESULTS.md) (verdict), raw [`bench/results/2026-12-09/`](../bench/results/2026-12-09/) |
| Balanced vs Playwright's own split, 3 shards | **−29.0 s (−41.5 %)**, 5 of 5 | same |
| LPT_AGING vs FIFO ordering | makespan −3.4 % to −7.5 % with mixed durations, but median queue wait **+48 % to +279 %**; FIFO stays the default | same |
| Scheduler outcome check (SCHED-001) | 675 case outcomes compared across strategies, **0 differ**; 130 executions, 0 invariant violations | same |
| API load baseline | create p95 **6.5 ms** at 10/s, list p95 **2.2 ms** at 40/s, 0 failed of 3,001 | [`benchmarks/LOAD_BASELINE.md`](benchmarks/LOAD_BASELINE.md), raw [`bench/results/load-2026-12-10/`](../bench/results/load-2026-12-10/) |

All numbers are from one machine (Apple M4, 16 GiB, Docker in OrbStack's VM). None of them is a capacity claim.

## Per PRD

| PRD | Evidence | Raw data | CI |
|---|---|---|---|
| 00 Governance, ADRs | [PRD-00](evidence/PRD-00.md) | [ADRs](decisions/) | — |
| 01 Monorepo, demo shop | [PRD-01](evidence/PRD-01.md) | [mode matrix](evidence/raw/prd-01-mode-matrix.txt) | [44576078151](https://github.com/samsaturn007-git/TestGrid/actions/runs/44576078151) |
| 02 Domain model, API | [PRD-02](evidence/PRD-02.md) | [API tests](evidence/raw/prd-02-api-tests.txt), [restart check](evidence/raw/prd-02-restart-check.txt), [contract drift](evidence/raw/prd-02-contract-drift.txt), [EXPLAIN](evidence/raw/prd-02-explain-runs-list.txt) | [44720764249](https://github.com/samsaturn007-git/TestGrid/actions/runs/44720764249) |
| 03 Worker, first run | [PRD-03](evidence/PRD-03.md) | [e2e Chromium](evidence/raw/prd-03-e2e-chromium.txt), [three engines](evidence/raw/prd-03-e2e-three-engines.txt), [kill check](evidence/raw/prd-03-kill-check.txt), [SIGTERM](evidence/raw/prd-03-sigterm-check.txt), [SKIP LOCKED mutation](evidence/raw/prd-03-skip-locked-mutation.txt) | [44884248978](https://github.com/samsaturn007-git/TestGrid/actions/runs/44884248978) |
| 04 Queue, outbox, leases | [PRD-04](evidence/PRD-04.md) | [crash tests](evidence/raw/prd-04-crash-tests.txt), [crash check](evidence/raw/prd-04-crash-check.txt), [kill check](evidence/raw/prd-04-kill-check.txt), [cancel races](evidence/raw/prd-04-cancel-races.txt), [deadlock before the fix](evidence/raw/prd-04-deadlock-before-fix.txt), [dispatch latency](evidence/raw/prd-04-dispatch-latency.txt), [secret scan](evidence/raw/prd-04-secret-scan.txt) | [44915182214](https://github.com/samsaturn007-git/TestGrid/actions/runs/44915182214) |
| 05 Dashboard | [PRD-05](evidence/PRD-05.md) | [dashboard e2e and axe](evidence/raw/prd-05-dashboard-e2e.txt) | [45054862295](https://github.com/samsaturn007-git/TestGrid/actions/runs/45054862295) |
| 06 Artifacts, timeline | [PRD-06](evidence/PRD-06.md) | [canary scan](evidence/raw/prd-06-scan-canary.txt), [retention](evidence/raw/prd-06-ac2-retention-live.txt), [kill timeline](evidence/raw/prd-06-ac5-kill-timeline.txt), [trace viewer](evidence/raw/prd-06-ac1-trace-viewer.png), [timeline](evidence/raw/prd-06-ac5-timeline.png), [case drawer](evidence/raw/prd-06-case-drawer.png) | [45230121570](https://github.com/samsaturn007-git/TestGrid/actions/runs/45230121570) |
| 07 Failure intelligence | [PRD-07](evidence/PRD-07.md) | [classifier evaluation](evidence/data/failure-eval.md) ([CSV](evidence/data/failure-eval.csv)), [three-engine run](evidence/raw/prd-07-eval-three-engines-run-1.md), [override](evidence/raw/prd-07-ac3-override-live.txt), [compare](evidence/raw/prd-07-ac4-compare-live.txt) | [45412284197](https://github.com/samsaturn007-git/TestGrid/actions/runs/45412284197) |
| 08 CLI, quality gate | [PRD-08](evidence/PRD-08.md) | [gate scenarios](evidence/raw/prd-08-gate-scenarios-local/results.txt) (one JSON per scenario beside it) | [45450008169](https://github.com/samsaturn007-git/TestGrid/actions/runs/45450008169), gate veto [45467626156](https://github.com/samsaturn007-git/TestGrid/actions/runs/45467626156) |
| 09 BrowserStack adapter | [PRD-09](evidence/PRD-09.md) (live run **partial**) | [four live attempts](evidence/raw/prd-09-live/), [integration notes](integrations/browserstack.md) §11 | [47211838991](https://github.com/samsaturn007-git/TestGrid/actions/runs/47211838991) |
| 10 Chaos lab | [PRD-10](evidence/PRD-10.md) | [scoreboard](evidence/chaos/2026-12-07/scoreboard.md), [every iteration](evidence/chaos/2026-12-07/iterations/), [validator self-test](evidence/raw/prd-10/chaos-selftest.txt), [D7 by hand](evidence/raw/prd-10/d7-by-hand.txt) | [47860215584](https://github.com/samsaturn007-git/TestGrid/actions/runs/47860215584) |
| 11 Scheduling, sharding | [PRD-11](evidence/PRD-11.md) | [results and verdict](benchmarks/RESULTS.md), [runs.csv](../bench/results/2026-12-09/runs.csv), [cases.csv](../bench/results/2026-12-09/cases.csv), [cold run](../bench/results/2026-12-10-cold/), [run log](evidence/raw/prd-11/bench-full-2026-12-09.txt) | [48409442527](https://github.com/samsaturn007-git/TestGrid/actions/runs/48409442527) |
| 12 Security, observability, load | [PRD-12](evidence/PRD-12.md) | [load baseline](benchmarks/LOAD_BASELINE.md), [Jaeger trace](evidence/prd-12/prd-12-jaeger-trace.png), [trace tree](evidence/prd-12/trace-tree.txt), [Grafana](evidence/prd-12/prd-12-grafana-dashboard.png), [static demo](evidence/prd-12/prd-12-demo-pages.png) | ci [48620167818](https://github.com/samsaturn007-git/TestGrid/actions/runs/48620167818), security [48620167792](https://github.com/samsaturn007-git/TestGrid/actions/runs/48620167792) |
| 13 Release | [PRD-13](evidence/PRD-13.md) | [clean-clone run](evidence/raw/prd-13/), [media](media/) | — |
| 14 Visual regression (optional) | [PRD-14](evidence/PRD-14.md) | [live drill](evidence/raw/prd-14/visual-drill-1.txt), [AC-3 checks](evidence/raw/prd-14/ac3-live.txt), [comparison page](media/visual-comparison.png), [review queue](media/visual-queue.png) | ci [50007445750](https://github.com/samsaturn007-git/TestGrid/actions/runs/50007445750), security [50007445787](https://github.com/samsaturn007-git/TestGrid/actions/runs/50007445787) |
| 15 Failure explainer (optional) | [PRD-15](evidence/PRD-15.md) | [AC-1 live](evidence/raw/prd-15/ac1-live.txt), [live eval](evidence/data/prd-15/explainer-eval.md), [offline eval](evidence/data/prd-15/explainer-eval-offline.md), [suggestion](media/explainer-suggestion.png), [settings](media/explainer-settings.png) | ci [50028225901](https://github.com/samsaturn007-git/TestGrid/actions/runs/50028225901), security [50028225941](https://github.com/samsaturn007-git/TestGrid/actions/runs/50028225941) |

## Benchmark plots

| Plot | What it shows |
|---|---|
| [A-makespan](benchmarks/img/A-makespan.png) | Ordering: makespan per cap and mixture, FIFO vs LPT_AGING |
| [A-median_wait](benchmarks/img/A-median_wait.png) | Ordering: median queue wait, the cost of LPT |
| [B-makespan](benchmarks/img/B-makespan.png) | Sharding: none, Playwright's split and balanced, at 2 and 3 shards |
| [B-observed-makespan](benchmarks/img/B-observed-makespan.png) | Sharding on the real `catalog-regression` suite |
| [cold-A-makespan](benchmarks/img/cold-A-makespan.png), [cold-A-median_wait](benchmarks/img/cold-A-median_wait.png) | The same cell with cold containers |

## Reproduce

| Evidence | Command |
|---|---|
| The reviewer path (REL-001) | `make up && make demo` |
| Chaos scoreboard | `make chaos DRILL=all REPEAT=10` (about 75 min) |
| Classifier evaluation | `make reset && make eval-failures` (deletes the local database) |
| Benchmarks | `make bench-setup && make bench` (6–8 h on the reference machine), then `make bench-analyze` |
| Load baseline | `bash load/run-baseline.sh <out-dir>` |
| Gate scenarios | `TESTGRID_TOKEN=… make gate-scenarios` |
| Container hardening | `make hardening-check` |
| Links in these docs | `bash scripts/link-check.sh` |

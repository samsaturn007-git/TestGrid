# Honest feature matrix (PRD-13 FR-6)

**Complete:** built, tested, and the test ran (live unless marked mocked).
**Partial:** built, but part of it isn't proven, or works only under conditions stated here.
**Not implemented:** not built. Several of these are deliberate non-goals (MASTER_PRD §5).

Every row links to its proof. The evidence files say which tests were live and which mocked.

## Orchestration and reliability

| Feature | Status | Notes and proof |
|---|---|---|
| Idempotent run creation (`Idempotency-Key`, same body → same run) | Complete | [PRD-02](evidence/PRD-02.md) |
| Transactional outbox → RabbitMQ, DB dispatcher owns ordering and the cap | Complete | [ADR-004](decisions/ADR-004-dispatch-ownership.md), [PRD-04](evidence/PRD-04.md) |
| Leases, generations and fencing; reaper; bounded retries with backoff | Complete | [PRD-04](evidence/PRD-04.md), [RUNBOOK §1](RUNBOOK.md) |
| Exactly-once **database** terminal transition | Complete | invariants I1–I2, [chaos scoreboard](evidence/chaos/2026-12-07/scoreboard.md) |
| Exactly-once **external execution** | Not implemented (by design) | Delivery is at-least-once. A worker cut off longer than its lease can still be running while the retry runs; its late result is refused (`410`, D7). [RUNBOOK §1](RUNBOOK.md), "What is not guaranteed" |
| Cancel, drain on `SIGTERM`, dead-letter queue and replay | Complete | [PRD-04](evidence/PRD-04.md) |
| Chaos lab: 10 drills, I1–I9 validator, scoreboard | Complete | 100 of 100 passed, [PRD-10](evidence/PRD-10.md) |
| Duration-aware LPT scheduling with aging | Complete, with a caveat | Makespan −3 % to −8 % with mixed durations, median wait much worse; FIFO stays the default. Aging is proven by property tests, not measured by the benchmark. [RESULTS.md](benchmarks/RESULTS.md) |
| Duration-balanced sharding | Complete | −65.8 % makespan on the synthetic suite at 3 shards; no gain over Playwright's split on a short, even suite. [RESULTS.md](benchmarks/RESULTS.md) |
| Rerun failed targets or failed cases | Complete | [PRD-05](evidence/PRD-05.md), [PRD-11](evidence/PRD-11.md) |

## Browsers and executors

| Feature | Status | Notes and proof |
|---|---|---|
| Chromium, Firefox, WebKit through Playwright in Docker | Complete | [PRD-03](evidence/PRD-03.md), `make demo` |
| **Safari** | Not implemented | WebKit here is Playwright's Linux WebKit build, not Safari on Apple hardware. Rendering, fonts, media and timing can differ. |
| Real mobile devices, device cloud | Not implemented (non-goal) | MASTER_PRD §5 |
| Executor abstraction (`LOCAL`, `BROWSERSTACK`) | Complete | [ADR-006](decisions/ADR-006-executors-and-cloud-targets.md) |
| BrowserStack Automate adapter | **Partial** | Mock-tested end to end: 14 worker contract tests and the API's client and sync tests. Live with the developer's account: credentials, tunnel and the budget guard worked, but **no test reached a remote browser** (the SDK rewrote the Playwright config; "No tests found"). Without credentials it is disabled and says why. [PRD-09](evidence/PRD-09.md) AC-3, [browserstack.md §11](integrations/browserstack.md) |
| Cloud session budget guard (per run, per day) | Complete | Live refusal of the 5th session of the day, [PRD-09](evidence/PRD-09.md) AC-4 |

## Results, analytics and CI

| Feature | Status | Notes and proof |
|---|---|---|
| Screenshots, Playwright traces, redacted logs, attempt timeline | Complete | [PRD-06](evidence/PRD-06.md) |
| Signed, expiring artifact links (≤ 5 min) and retention purge | Complete | [ADR-005](decisions/ADR-005-artifact-storage.md), [PRD-06](evidence/PRD-06.md) |
| Failure fingerprints, rule-based categories, human override | Complete | 104/108 right after each run, 107/108 final, [failure-eval.md](evidence/data/failure-eval.md) |
| Rolling flaky detection (case health) | Complete, with a known effect | Runs of different fixture modes share one window, so alternating pass and defect runs label a case `FLAKY` (contracts §8.3) |
| Run comparison ("compare with last green") | Complete | [PRD-07](evidence/PRD-07.md) |
| CLI with exit codes 0 / 1 / 2 / 3 | Complete | [PRD-08](evidence/PRD-08.md), gate scenarios |
| Versioned quality policy, audited and expiring quarantine, SUGGEST and AUTO modes | Complete | [PRD-08](evidence/PRD-08.md) |
| GitHub Actions gate with a deployment veto | Complete | The deploy job is simulated: it prints what it would deploy. Red-gate run [45467626156](https://github.com/samsaturn007-git/TestGrid/actions/runs/45467626156) |
| AI failure explanations | Optional PRD-15: off by default, offline mock evaluated; no live model run recorded | Opt-in per project (`admin`), redacted and bounded evidence, cited and schema-checked answers, invalid ones discarded, daily caps; never changes a status, category or gate ([ADR-009](decisions/ADR-009-failure-explainer.md), [review](integrations/explainer.md), [PRD-15](evidence/PRD-15.md)). Its agreement with labels is the mock heuristic's, not a model's. |
| Visual regression (screenshot baselines, three-pane review, audited approval) | Complete for the `visual-smoke` suite (optional PRD-14) | Captures compared by the API with Playwright's colour metric, versioned baselines, `baseline:write` approvals, a non-blocking `visual-diff` gate rule ([ADR-008](decisions/ADR-008-visual-regression.md), [PRD-14](evidence/PRD-14.md)). Baselines are per browser build and per engine image: not pixel equality across operating systems, and not a Percy or Argos equivalent. |

## Dashboard

| Feature | Status | Notes and proof |
|---|---|---|
| Live run matrix over SSE with replay, worker registry | Complete | [PRD-05](evidence/PRD-05.md) |
| Failure groups, case history, compare, quarantines, policy, benchmarks, chaos pages | Complete | PRD-07, PRD-08, PRD-10, PRD-11 evidence |
| Accessibility | Partial | axe (WCAG 2.2 A/AA) in a real browser on most pages and in both themes; no manual screen-reader pass. [ACCESSIBILITY.md](ACCESSIBILITY.md) |
| Static read-only demo | Complete | https://samsaturn007-git.github.io/TestGrid/, a recording of real local runs; no writes, no artifacts. [PRD-12](evidence/PRD-12.md) |

## Security and operations

| Feature | Status | Notes and proof |
|---|---|---|
| Manifest-only execution: no client URLs, code, regexes or Playwright flags | Complete | [ADR-003](decisions/ADR-003-safe-execution-boundary.md), `InputValidationApiTest` |
| Scoped bearer tokens on every `/api/v1` call; rate limits | Complete | [ADR-007](decisions/ADR-007-api-authentication.md), [PRD-12](evidence/PRD-12.md) |
| Hardened containers (non-root, no capabilities, read-only, limits, no Docker socket) | Complete | `make hardening-check`, [OPERATIONS §1](OPERATIONS.md) |
| Secret scanning, dependency and image scans, CodeQL | Complete | [SECURITY.md](../SECURITY.md), `security.yml` |
| SBOM | Complete (generated); published with the release | `scripts/release-assets.sh`: Syft SPDX SBOMs of the source tree and each default image, plus `SHA256SUMS`, attached to each GitHub Release ([v1.0.0](release/v1.0.0.md), [v1.1.0](release/v1.1.0.md), [v1.1.1](release/v1.1.1.md)) |
| Image signing | Not implemented | No registry is published; images are built locally |
| OpenTelemetry traces across API → AMQP → worker → Playwright; Prometheus, Grafana, alerts | Complete | [OPERATIONS §3](OPERATIONS.md), [PRD-12](evidence/PRD-12.md). Alerts show in Prometheus; nothing pages anyone. |
| Load baseline (k6) | Complete, a baseline only | One machine, no knee found, [LOAD_BASELINE.md](benchmarks/LOAD_BASELINE.md) |
| SSO, organisations, multi-tenancy, billing | Not implemented (non-goal) | One project and environment tokens. `CallerScope` resolves every caller to the local project. |

## Scale limits (single node)

- **One machine.** Everything runs in one Docker Compose stack: PostgreSQL, RabbitMQ (a single node with quorum queues), the API, the workers and the artifact store on a local volume. Nothing is replicated, and losing the host loses the stack.
- **Measured on 16 GiB.** The defaults are 1 worker × 1 slot and `global_max_sessions = 3`. The benchmark ran up to cap 3 and the load test 2 workers × 2 slots with no browser. Nothing measured says how far it scales.
- **The API is one instance.** Its loops (dispatcher, reaper, outbox, quality sweep) use `FOR UPDATE SKIP LOCKED` and DB-clock leases, so a second instance should be safe by design. It has never been run or tested.
- **Jaeger and Prometheus keep data in memory or tmpfs** (Jaeger in memory, Prometheus for 2 days). Restarting them loses it.
- **The dashboard is for a trusted network.** nginx writes the UI token into the page, and every port binds to `127.0.0.1` ([ADR-007](decisions/ADR-007-api-authentication.md)).

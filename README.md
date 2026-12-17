# TestGrid

Run Playwright suites across Chromium, Firefox and WebKit. Track each attempt from the queue to its final result, even when a worker crashes.

[**Open the recorded demo**](https://samsaturn007-git.github.io/TestGrid/) · [Local setup](#quick-start) · [Architecture](#architecture) · [Recovery drills](docs/evidence/chaos/2026-12-07/scoreboard.md)

[![ci](https://github.com/samsaturn007-git/TestGrid/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/samsaturn007-git/TestGrid/actions/workflows/ci.yml)

![A run on three engines fills in live, a failed case opens with its screenshot and trace, then the run is compared with the last green one](docs/media/demo.gif)

## What happens when a worker disappears?

In this run, the first Chromium worker stopped sending heartbeats. Once its lease expired, TestGrid marked the attempt `ABANDONED` and queued a retry. The next attempt finished the test. The run passed, and the timeline kept both attempts.

![Chromium timeline with an abandoned attempt above a successful retry](docs/media/worker-kill-timeline.png)

A retry can execute the same test twice. The database accepts only one terminal result for the target. The [recovery design](#architecture) explains how the API rejects a late result from the first worker.

### Read the retry from three angles

| Question | Evidence |
| --- | --- |
| Why could a second worker start? | The [lease protocol](docs/ARCHITECTURE.md) describes how the reaper handles a missed heartbeat. |
| What if the original worker returns late? | The [dispatch decision](docs/decisions/ADR-004-dispatch-ownership.md) explains how the database checks the lease generation. |
| What should a reviewer see? | Compare the [attempt timeline](docs/media/worker-kill-timeline.png) with the [chaos scoreboard](docs/media/chaos-scoreboard.png). One shows the history of a target. The other summarizes recovery across fault scenarios. |

## What this demonstrates

| Area | What is built | Proof |
|---|---|---|
| Distributed correctness | Idempotent API, transactional outbox, DB-owned dispatch, leases with fencing generations, a reaper, at-least-once delivery with exactly-once terminal state | 10 chaos drills × 10 repeats, **100/100 passed**, invariants I1–I9 held ([scoreboard](docs/evidence/chaos/2026-12-07/scoreboard.md)) |
| Failure intelligence | Normalised fingerprints, 6 ordered rules with confidence and override, rolling flaky detection, run comparison | **107 of 108** labelled failures classified correctly ([evaluation](docs/evidence/data/failure-eval.md)) |
| CI quality gate | A CLI with exit codes 0 / 1 / 2 / 3, versioned policy, audited and expiring quarantine, a deploy veto | [gate scenarios](docs/evidence/raw/prd-08-gate-scenarios-local/results.txt), [red-gate run](https://github.com/samsaturn007-git/TestGrid/actions/runs/45467626156) |
| Scheduling algorithms | LPT with aging (proven wait bound), duration-balanced sharding (LPT bin-packing) | **−65.8 %** makespan at 3 shards, plus the cases where it didn't help ([results](docs/benchmarks/RESULTS.md)) |
| Observability | OpenTelemetry across API → AMQP → worker → each test, Prometheus, Grafana, alerts | [Jaeger trace](docs/evidence/prd-12/prd-12-jaeger-trace.png), [Grafana](docs/evidence/prd-12/prd-12-grafana-dashboard.png) |
| Security | Manifest-only execution, scoped tokens, hardened containers, secret, dependency and image scans, CodeQL | [ADR-003](docs/decisions/ADR-003-safe-execution-boundary.md), [ADR-007](docs/decisions/ADR-007-api-authentication.md), [SECURITY.md](SECURITY.md) |
| Product UI | React dashboard: live browser matrix over SSE, timeline, artifacts, failure groups, compare, quarantines; axe-checked | [screenshots](docs/media/), [accessibility notes](docs/ACCESSIBILITY.md) |

## Technology stack

| Component | Responsibility |
| --- | --- |
| Java 21, Spring Boot and PostgreSQL | Store run state, grant worker leases and evaluate the CI policy |
| RabbitMQ and TypeScript workers | Dispatch registered suites and run Playwright under a shared session limit |
| React, Vite and TanStack Query | Stream run updates over server-sent events and display logs, traces and screenshots |
| OpenTelemetry, Jaeger, Prometheus and Grafana | Trace a job through the API and broker and inspect worker metrics with the optional observability profile |

## Quick start

Allow about ten minutes for a first run. No accounts or credentials are required.

You need Docker with at least 8 GiB of memory, `git`, `make` and Node 26 (versions in [`docs/VERSIONS.md`](docs/VERSIONS.md)). `make demo` needs no `pnpm install`; that is only for running the tests (`make install && make test`).

```bash
git clone https://github.com/samsaturn007-git/TestGrid.git && cd TestGrid
make demo PROFILE=obs         # builds and starts the stack, then runs the four scenarios
```

`make demo` creates `.env` from `.env.example` (fake local values only), starts every service on `127.0.0.1`, and then runs:

1. **pass:** `checkout-smoke` on all three engines, all 6 cases pass on each;
2. **product defect:** the shop's cart total is wrong, so `cart-total` fails with `ASSERTION` on every engine. It is grouped as `PRODUCT_SUSPECTED`, and compare with the last green run shows a `NEW_FAILURE`;
3. **flaky:** a late order confirmation makes `checkout-happy-path` pass only on its retry. Case health labels it `FLAKY`, and the quarantine page suggests it;
4. **worker kill:** `SIGKILL` the worker during a 30 s test. The lease runs out, the reaper abandons attempt 1 and keeps it, and attempt 2 passes on the restarted worker.

It ends with the dashboard, Jaeger and Grafana URLs. Without `PROFILE=obs` it skips tracing and uses about 1.5 GiB less memory. `make down` stops everything.

**Timing.** From a clean clone, the scenarios took about 2.5 minutes and the whole command 3 minutes with Docker's image cache warm ([log](docs/evidence/raw/prd-13/clean-clone-demo.txt)). A first build also downloads the images, including Playwright's ~4 GiB one; CI builds the whole stack from scratch in about 2 minutes. Details: [`docs/evidence/PRD-13.md`](docs/evidence/PRD-13.md). Troubleshooting: [`docs/OPERATIONS.md` §5](docs/OPERATIONS.md).

## Architecture

```mermaid
flowchart LR
  CLI[CLI / CI gate] -->|REST, bearer token| API
  UI[React dashboard] -->|REST, SSE| NGINX[nginx] --> API
  API[Spring Boot API] -->|one tx: targets + outbox| PG[(PostgreSQL)]
  API -->|dispatcher publishes outbox| MQ[[RabbitMQ quorum queues]]
  MQ --> W[Playwright worker]
  W -->|claim / heartbeat / complete with lease token| API
  W -->|screenshots, traces, logs| API --> FS[(artifact store)]
  W --> SHOP[demo shop with fixture modes]
  API -. OTLP .-> COL[OTel collector] -.-> J[Jaeger]
  W -. OTLP .-> COL
  P[Prometheus] -. scrape .-> API
  P --> G[Grafana]
```

The database decides and the broker only delivers. Creating a run inserts `QUEUED` targets. A dispatcher loop, under an advisory lock, releases at most `cap − active − dispatched` of them per tick, choosing by the active policy (FIFO or LPT with aging). It writes each one to an outbox in the same transaction. A worker must claim with the current dispatch generation, holds a lease it renews by heartbeat, and completes with the lease token. A dead worker's lease runs out, and the reaper requeues the target with a new generation. A stale message is refused with `409`; a zombie worker's late result is refused with `410`.

| Decision | Record |
|---|---|
| Java/Spring Boot API, TypeScript worker and CLI, React, PostgreSQL, RabbitMQ | [ADR-001](docs/decisions/ADR-001-stack.md) |
| Build in stages: one worker first, then the queue, then analytics | [ADR-002](docs/decisions/ADR-002-phased-delivery.md) |
| Run only suites from a committed manifest: no client URLs, code or flags | [ADR-003](docs/decisions/ADR-003-safe-execution-boundary.md) |
| The DB dispatcher owns order and the cap; outbox; leases and generations | [ADR-004](docs/decisions/ADR-004-dispatch-ownership.md) |
| Artifacts on a local store, reached only through short signed links | [ADR-005](docs/decisions/ADR-005-artifact-storage.md) |
| Executors behind one interface; BrowserStack optional and budgeted | [ADR-006](docs/decisions/ADR-006-executors-and-cloud-targets.md) |
| Scoped bearer tokens on every API call | [ADR-007](docs/decisions/ADR-007-api-authentication.md) |

More: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (lease protocol, invariants, scheduling proof), [`docs/interview/ONE_PAGER.md`](docs/interview/ONE_PAGER.md), and the [rendered API reference](docs/api/index.html) (Redoc; source [`api/openapi.yaml`](api/openapi.yaml)).

## Correctness proof

Nine invariants ([ARCHITECTURE §5](docs/ARCHITECTURE.md)) are enforced in the database where possible: partial unique indexes, conditional updates, `CHECK`s and triggers. A validator checks them after every chaos drill.

| Drill | Recovery (median of 10) |
|---|---|
| Worker killed after the claim / mid-test | 37.4 s / 78.4 s |
| Duplicate delivery; crash after complete, before ack | 2.3 s; 2.4 s |
| Broker restart; API restart; PostgreSQL restart | 43.5 s; 32.4 s; 32.3 s |
| Zombie worker (`SIGSTOP`, reassigned, `SIGCONT` → `410`) | 75.6 s |
| Artifact store unwritable; browser launch failure | 12.3 s; 2.2 s |

All 100 runs passed with every invariant held ([scoreboard and per-iteration logs](docs/evidence/chaos/2026-12-07/)). Recovery time is dominated by the 30 s lease and the 5 s reaper tick, by design. What is **not** guaranteed, such as exactly-once external execution, is listed in [RUNBOOK §1](docs/RUNBOOK.md).

## Benchmarks

The protocol: 5 matched trials per cell, alternating order, invariants checked around every execution, raw CSVs committed, and every number generated by [`bench/analyze.py`](bench/analyze.py). The full write-up, including the negative results, is in [`docs/benchmarks/RESULTS.md`](docs/benchmarks/RESULTS.md).

![Makespan by sharding mode](docs/benchmarks/img/B-makespan.png)

- **Sharding helps when balanced.** Duration-balanced sharding at 3 shards: 120.0 s → 41.0 s on the synthetic suite, 5/5 pairs. Playwright's own split reached 70.0 s, because both 30 s cases landed in one shard.
- **Ordering is a trade-off.** LPT_AGING shortened mixed batches by 3–8 % but raised the median queue wait by 48–279 %, so **FIFO stays the default**.
- **Where it didn't help:** at cap 1, with equal durations, and with balanced vs native sharding on the short, even real suite (p = 1.0).
- **Load baseline** (one laptop, not a capacity claim): `POST /runs` p95 6.5 ms at 10/s, list p95 2.2 ms at 40/s, 0 errors ([LOAD_BASELINE.md](docs/benchmarks/LOAD_BASELINE.md)).

## Test health

- **Classifier:** confusion matrices over 108 labelled failures from 6 fixture scenarios on 3 engines ([failure-eval.md](docs/evidence/data/failure-eval.md)). Infrastructure faults were never labelled product defects. The 4 first-sight misses are explained there: three are a real defect that looked flaky because of earlier runs, and one is a flaky run that happened to pass.
- **Flaky detection** is a rolling window per (case, engine): flip rate ≥ 0.2, or at least two passes that needed a retry. Quarantine is suggested, audited and always expires.
- **Comparison:** `NEW_FAILURE`, `FIXED`, `STILL_FAILING` (with "fingerprint changed"), `FLAKY_IN_HEAD`, and duration regressions, against the last green run.

## Security model

- **Nothing user-supplied runs.** A run names a suite key from the committed manifest and some engines. The API rejects URLs, code, regexes, Playwright flags and unknown fields ([ADR-003](docs/decisions/ADR-003-safe-execution-boundary.md)).
- **Every `/api/v1` call needs a scoped bearer token.** Tokens are stored as sha256 and rate-limited per token. The worker uses a separate internal port and token, and every attempt carries its own lease token ([ADR-007](docs/decisions/ADR-007-api-authentication.md)).
- **Artifacts** are reachable only through HMAC-signed links that expire in ≤ 5 minutes. Logs and messages are redacted, and a canary secret is scanned for everywhere it could leak ([PRD-06](docs/evidence/PRD-06.md)).
- **Containers** run non-root, with no capabilities, a read-only root filesystem, resource limits and no Docker socket. Every port is bound to `127.0.0.1` (`make hardening-check`).
- **CI** runs gitleaks, `pnpm audit`, Trivy on the filesystem and images, and CodeQL, with `permissions: contents: read` and actions pinned to SHAs ([SECURITY.md](SECURITY.md)).

## Feature matrix and limitations

The complete, honest list is in [`docs/FEATURE_MATRIX.md`](docs/FEATURE_MATRIX.md). The ones that matter most:

- **WebKit is not Safari.** It is Playwright's Linux WebKit build, which catches engine differences but isn't Safari sign-off.
- **BrowserStack is partial.** The adapter is mock-tested end to end. Live, the credentials, the tunnel and the budget guard worked, but no test reached a remote browser yet ([PRD-09](docs/evidence/PRD-09.md)).
- **Single node, single project.** No replication, no multi-tenancy or SSO. Every number comes from one 16 GiB laptop.
- **Visual regression is modest** (optional PRD-14): one suite of screenshots per engine, compared within one pinned image; a Playwright upgrade needs every baseline re-approved ([ADR-008](docs/decisions/ADR-008-visual-regression.md)).
- **The AI explainer is optional and unproven on a real model** (optional PRD-15): off by default, offline mock by default; its evaluation measures the pipeline, not a model's accuracy ([ADR-009](docs/decisions/ADR-009-failure-explainer.md)).
- **Not built:** image signing. Images are built locally, not published.

## Screenshots and walkthrough

| | | |
|---|---|---|
| [Run detail](docs/media/run-detail.png): matrix, quality gate, attempts, timeline | [Failed case](docs/media/failure-drawer.png): error, screenshot, trace | [Compare with last green](docs/media/compare.png) |
| [Failure group](docs/media/failure-group.png): rule, evidence, override | [Quarantine suggestion](docs/media/quarantines.png) | [Worker kill timeline](docs/media/worker-kill-timeline.png) |
| [Chaos scoreboard](docs/media/chaos-scoreboard.png) | [Jaeger trace](docs/media/jaeger-trace.png) | [Grafana](docs/media/grafana-dashboard.png) |
| [Benchmarks](docs/media/benchmarks.png) | [Quality gate](docs/media/quality-gate-panel.png) | [Case history](docs/media/case-history.png) |

[Open the read-only dashboard](https://samsaturn007-git.github.io/TestGrid/) to explore recorded runs. The [screenshot script](scripts/media-shots.mjs) and [walkthrough recorder](scripts/record-walkthrough.mjs) show how the media was captured.

## Evidence and docs

| | |
|---|---|
| [`docs/EVIDENCE_INDEX.md`](docs/EVIDENCE_INDEX.md) | Every PRD's evidence, raw data, plots and CI run, and how to reproduce each |
| [`docs/interview/`](docs/interview/) | One-pager, 16 defence questions with code links, resume bullets |
| [`docs/OPERATIONS.md`](docs/OPERATIONS.md), [`docs/RUNBOOK.md`](docs/RUNBOOK.md) | Hardening, observability, troubleshooting; failure guarantees and recovery |
| [`docs/API_AND_DATA_CONTRACTS.md`](docs/API_AND_DATA_CONTRACTS.md) | Statuses, tables, endpoints, events, problem types: the vocabulary source of truth |
| [`docs/PROJECT_KIT.md`](docs/PROJECT_KIT.md) | How the project was planned and built, one PRD at a time |

## Repository map

| Folder | Contents |
|---|---|
| `api/` | Spring Boot 4 / Java 21 API: dispatch, leases, analytics, quality gate (Maven wrapper) |
| `worker/` | Playwright worker (TypeScript): consumer, executors, suites, OTel reporter |
| `web/` | React 19 dashboard (Vite), served by nginx |
| `cli/` | `testgrid` CLI and the CI gate |
| `chaos/` | Chaos drills and the I1–I9 validator |
| `bench/`, `load/` | Benchmark runner and analysis; k6 load scripts |
| `demo-shop/` | The owned shop under test, with per-session fixture modes |
| `infra/` | Docker Compose, the observability configuration |
| `packages/contracts/` | Generated TypeScript types from the OpenAPI spec |

## License

Released under the [MIT License](LICENSE).

# TestGrid: architecture on one page

**What it is.** A test orchestration service. A suite from a committed manifest runs on Chromium, Firefox and WebKit (Playwright in Docker), or optionally on BrowserStack. Results come back with screenshots, traces and logs; failures are fingerprinted and categorised; and a CI gate turns them into an exit code. It is built to be **correct under failure** and to **show its evidence**.

```mermaid
flowchart LR
  CLI[CLI / CI gate] -->|REST + bearer token| API
  UI[React dashboard] -->|REST, SSE| NGINX[nginx] --> API
  API[Spring Boot API] -->|one tx: targets + outbox| PG[(PostgreSQL)]
  API -->|dispatcher publishes outbox| MQ[[RabbitMQ<br/>quorum queues]]
  MQ --> W[Playwright worker]
  W -->|claim / heartbeat / complete<br/>lease token| API
  W -->|screenshots, traces, logs| API --> FS[(artifact store)]
  W --> SHOP[demo shop<br/>fixture modes]
  API -. OTLP .-> COL[OTel collector] -.-> J[Jaeger]
  W -. OTLP .-> COL
  P[Prometheus] -. scrape .-> API
  P --> G[Grafana]
```

## The five decisions that matter

| Decision | Why | Cost | Record |
|---|---|---|---|
| **The database decides, the broker only delivers.** A DB dispatcher picks targets under an advisory lock and writes them to an outbox in the same transaction. | The cap is enforced in one place, the scheduling policy really controls order, and a committed dispatch is never lost. | A central loop; up to one 250 ms tick of latency. | [ADR-004](../decisions/ADR-004-dispatch-ownership.md) |
| **Leases with generations.** A claim must name the current `dispatch_generation`; every later call carries a lease token, checked by hash against the DB clock. | A duplicate or stale message gets `409`; a zombie worker's late result gets `410` and overwrites nothing. | A worker cut off longer than the lease loses its work. | [ARCHITECTURE §4](../ARCHITECTURE.md) |
| **At-least-once delivery, exactly-once DB transition.** Terminal statuses are set with conditional updates; I1 is a partial unique index. | Redelivery is harmless. | A test may *execute* twice; only one result counts. | [RUNBOOK §1](../RUNBOOK.md) |
| **Manifest-only execution.** Clients name a suite key and engines; never URLs, code, regexes or Playwright flags. | The API can't be turned into a remote browser for arbitrary sites. | No "run my script" feature. | [ADR-003](../decisions/ADR-003-safe-execution-boundary.md) |
| **Explainable analytics, not ML.** Normalised fingerprints, six ordered rules with a confidence, rolling case health. | Every label can be explained and overridden, and it is evaluated on labelled fixtures. | Rules need tuning; short histories mislabel (documented). | [contracts §8](../API_AND_DATA_CONTRACTS.md) |

## What is proven, and how

- **Invariants I1–I9** ([ARCHITECTURE §5](../ARCHITECTURE.md)) are checked by a validator after each of **100 chaos drill runs**: worker kill, duplicate delivery, crash before ack, broker, API and database restarts, zombie worker, artifact store down, browser launch failure. **100/100 passed** ([scoreboard](../evidence/chaos/2026-12-07/scoreboard.md)).
- **Failure classifier:** 107 of 108 labelled occurrences correct after all scenarios ran ([failure-eval.md](../evidence/data/failure-eval.md)).
- **Scheduling:** duration-balanced sharding cut a synthetic suite's makespan by 65.8 % at 3 shards. LPT ordering shortened batches 3–8 % but made the typical wait much worse, so FIFO stays the default ([RESULTS.md](../benchmarks/RESULTS.md)).
- **Traces** cross the AMQP hop by hand, so one Jaeger waterfall spans API → queue → worker → each Playwright test ([OPERATIONS §3](../OPERATIONS.md)).

## Limits

One node, one project, Playwright WebKit (not Safari). BrowserStack has been run live only partially. Numbers are from one 16 GiB laptop. See [FEATURE_MATRIX.md](../FEATURE_MATRIX.md).

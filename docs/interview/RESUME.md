# Resume bullets (PRD-13 FR-7, AC-4)

Every number below traces to a committed file, named after the bullet. Rules from [`PORTFOLIO_PLAYBOOK.md`](../PORTFOLIO_PLAYBOOK.md): no number that wasn't measured, the BrowserStack path is described as partial, and no AI accuracy claim (PRD-15's explainer is built, but no live model run is recorded).

**TestGrid: cross-browser test orchestration platform** | Java 21, Spring Boot, TypeScript, React, PostgreSQL, RabbitMQ, Playwright, OpenTelemetry, Docker, GitHub Actions

- Built a test orchestration service with transactional-outbox dispatch, lease-and-generation fencing and idempotent result finalization. Verified it with a 10-drill chaos lab (worker kill, duplicate delivery, zombie worker, broker, API and database restarts) over **100 runs with zero invariant violations** across 9 checked invariants.
  *Source:* [`docs/evidence/chaos/2026-12-07/scoreboard.md`](../evidence/chaos/2026-12-07/scoreboard.md) (10 drills × 10, all passed, I1–I9 held).

- Implemented explainable failure intelligence: normalized fingerprints, a 6-rule taxonomy with confidence scores and human override, rolling flaky detection with audited, expiring quarantine, and run-to-run comparison. It classified **107 of 108** labelled failures correctly (104 of 108 at first sight) across 6 fixture scenarios on 3 browser engines.
  *Source:* [`docs/evidence/data/failure-eval.md`](../evidence/data/failure-eval.md).

- Designed duration-balanced sharding (greedy LPT bin-packing on predicted durations) that cut a synthetic suite's makespan **65.8 % (120 s → 41 s) at 3 shards** and beat Playwright's native sharding by 41.5 %, in 5 of 5 matched trials. Also reported where it didn't help: longest-first ordering raised median queue wait by 48–279 %, so FIFO stayed the default.
  *Source:* [`docs/benchmarks/RESULTS.md`](../benchmarks/RESULTS.md), raw CSVs in [`bench/results/2026-12-09/`](../../bench/results/2026-12-09/).

- Instrumented the API, queue and workers with OpenTelemetry, carrying trace context across the AMQP hop by hand, so one trace spans request → dispatch → worker → each browser test; added Prometheus metrics, Grafana and alerts. Shipped a CLI and GitHub Actions quality gate whose exit codes separate product failures (1) from infrastructure or deadline problems (2), with a deploy job that a red gate vetoes.
  *Source:* [`docs/OPERATIONS.md`](../OPERATIONS.md) §3, [`docs/evidence/prd-12/trace-tree.txt`](../evidence/prd-12/trace-tree.txt), [`docs/evidence/PRD-08.md`](../evidence/PRD-08.md), red-gate run [45467626156](https://github.com/samsaturn007-git/TestGrid/actions/runs/45467626156).

## Optional fourth line, if space allows

- Hardened the stack: scoped bearer tokens on every API call, manifest-only execution (no client URLs, code or flags), non-root read-only containers with no capabilities, and CI secret, dependency and image scans plus CodeQL. A k6 baseline measured create p95 at 6.5 ms and list p95 at 2.2 ms at 50 requests/s, with 0 errors, on one laptop.
  *Source:* [`docs/evidence/PRD-12.md`](../evidence/PRD-12.md), [`docs/benchmarks/LOAD_BASELINE.md`](../benchmarks/LOAD_BASELINE.md).

## Say it carefully

- "100 runs" means 10 drills × 10 repeats on one machine. It is not a claim about production traffic.
- The sharding number is on a **synthetic** suite of sleeps. On the real 12-case suite, balanced and native sharding were the same (p = 1.0).
- BrowserStack: "an executor abstraction with a BrowserStack adapter, mock-tested; live credentials, tunnel and budget guard verified, end-to-end remote run not yet completed." Never say "runs on BrowserStack".
- WebKit is Playwright's WebKit, not Safari.

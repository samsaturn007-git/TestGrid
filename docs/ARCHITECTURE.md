# System Architecture and Engineering Invariants — v2

The vocabulary used here (statuses, tables, events) is defined in `docs/API_AND_DATA_CONTRACTS.md`. Where this file and the contracts differ, the contracts win; fix this file in the same PR.

## 1. Components

| Component | Tech | Owns | Network |
|---|---|---|---|
| `web/` | React, TypeScript, Vite, Tailwind, TanStack Query, React Router | UI only. Holds no source-of-truth state | edge |
| `api/` | Java 21, Spring Boot, Spring Security, Flyway, springdoc-openapi | All state transitions, scheduling decisions, quality evaluation | edge (public port), internal (worker port) |
| `worker/` | Node, TypeScript, Playwright Test, pino, zod | Running allowlisted suites; reporting results | internal only |
| `demo-shop/` | Vite + React SPA with a small Express API | Deterministic fixture target | internal only |
| `cli/` | Node, TypeScript | CI submission, polling, quality gate exit codes | client |
| `chaos/` | Node, TypeScript | Fault drills and the invariant validator (local profile only) | internal |
| `packages/contracts` | Generated OpenAPI types, manifest JSON Schema, shared enums | Contract drift check in CI | — |
| PostgreSQL | pinned major version | Source of truth | internal |
| RabbitMQ (PRD-04+) | quorum queues | Transport only. Never the source of truth | internal |
| Observability (PRD-12, Compose profile `obs`) | OpenTelemetry Collector, Prometheus, Grafana, Jaeger | Traces, metrics, dashboards | internal plus a localhost UI |

## 2. Stages

### Stage A — first working path (PRDs 01–03)
```mermaid
flowchart LR
  UI[Dashboard / curl] -->|POST run| API[Spring Boot API]
  API --> DB[(PostgreSQL)]
  W[Single worker] -->|POST /internal/v1/claims/next<br/>FOR UPDATE SKIP LOCKED| API
  W -->|start / heartbeat / complete| API
  W -->|allowlisted base URL| SHOP[demo-shop]
```
- **Pull model:** the worker polls with `claims/next` (PRD-03 only; removed in PRD-04 T3, where the worker claims the target named in a dispatch message, CONFLICT_REGISTER N11).
- **Claim query:** `SELECT … FROM run_targets WHERE status='QUEUED' AND (not_before IS NULL OR not_before <= now()) ORDER BY queued_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`, followed by the attempt insert in the same transaction.
- Even with a single worker, the lease protocol is real from day one. Statuses are never faked in the UI.

### Stage B — durable dispatch (PRD-04+)
```mermaid
flowchart TD
  API[API] -->|tx: targets + run_events| DB[(PostgreSQL)]
  DISP[Dispatcher - inside API] -->|tx: pick by policy, set dispatched, insert outbox| DB
  PUB[Outbox publisher] -->|publisher confirms| MQ[(RabbitMQ)]
  MQ -->|prefetch = slots| W1[Worker 1] & W2[Worker 2] & WN[Worker N]
  W1 & W2 & WN -->|claim by targetId + generation| API
  REAPER[Lease reaper] -->|expire, ABANDONED, requeue / INFRA_ERROR| DB
```

### Stage C — observable, gated, optional cloud (PRDs 06–12)
- Artifact storage behind an interface: local volume by default, with an optional S3-compatible adapter.
- SSE streams from `run_events`. Postgres `LISTEN/NOTIFY` wakes the stream; the table remains the source of truth.
- The CLI and GitHub Actions read the quality evaluation from the server.
- The BrowserStack executor is a second worker executor. It reports through the same internal API.
- OpenTelemetry trace context flows: HTTP → outbox row → AMQP header → worker → Playwright child process environment.

## 3. Dispatch and scheduling ownership

To be ratified as **ADR-004** in PRD-00.

**Decision (proposed):** the database decides the order; the broker only delivers.

- **Run creation** inserts targets as `QUEUED`. Nothing is published yet.
- **The dispatcher**
  - Runs as a scheduled loop of about 250 ms, plus a nudge on `RUN_CREATED` and on every completion.
  - Under a `pg_advisory_xact_lock`, it computes `free = global_max_sessions − active_attempts − dispatched_unclaimed`.
  - It selects up to `free` eligible targets using the active policy (PRD-11 FR-2: a `Scheduler` picks from a window of the 500 oldest eligible targets, read without locking; only the picked rows are then locked, `SKIP LOCKED`, with the conditions checked again):
    - `FIFO` in PRD-04
    - `LPT_AGING` in PRD-11 (below)
  - For each one it sets `dispatched_at`, increments `dispatch_generation`, and writes `outbox_events`, all in one transaction.
- **Why:** this keeps the broker queue short (at most the cap), so the scheduling policy actually controls execution order. It also makes the global cap enforceable in a single place.
- **Defence in depth:** the claim still re-checks capacity and the generation.
- **Trade-off:** the dispatcher becomes a central component.
  - It is single-instance in local mode; the advisory lock makes running several copies safe.
  - It adds up to one dispatch tick of latency.
  - The evidence must measure that latency, not assume it.

### LPT_AGING and its maximum wait (PRD-11 FR-2)

`PUT /scheduler` switches between `FIFO` and `LPT_AGING`, and sets the aging weight `w` and the cap `c`. It is local profile only and audited (CONFLICT_REGISTER N54). The dispatcher reads the row on every tick, and `TARGET_DISPATCHED` records the `policy` and `predictedMs` used.

**The rule.** Each waiting target x has an arrival time `a_x` (`queued_at`), a prediction `p_x` (`predicted_ms`, 0 if missing) and at time t the score `effective_x(t) = p_x + w·(t − a_x)`. The highest score goes first. Ties go to the older target, then the smaller id. A max-heap is built bottom-up over the window in O(n). Each of the `free` releases is an O(log n) poll.

**The order is fixed while targets wait.** For two waiting targets i and j:

`effective_i(t) − effective_j(t) = (p_i − w·a_i) − (p_j − w·a_j)`.

The time t cancels out. So LPT_AGING is the same as sorting by the fixed key `k = a − p/w`, smallest first, and the order of two waiting targets never flips. This is why `w > 0` is required: the database CHECK `scheduler_settings_lpt_needs_aging` and a `400` on `PUT` enforce it. With `w = 0` there is no key, and a stream of long targets starves a short one for as long as the stream lasts (`LptAgingSchedulerTest.pureLptStarvesAShortTargetAndAgingBoundsItsWait`).

**Who can overtake x.** Target j goes before x only if `k_j ≤ k_x`, that is `a_j ≤ a_x + (p_j − p_x)/w`. With `P_MAX` the largest prediction in the workload:

- `Δ_x = (P_MAX − p_x)/w ≤ P_MAX/w`.
- Nothing that arrives later than `a_x + Δ_x` ever starts before x.
- The 500-target window does not change this. It holds the oldest waiting targets, so a target newer than x is in the window only if x is.

**The bound.** Notation:

- `S_x` is every other target that was not yet running at `a_x` and arrived by `a_x + Δ_x`.
- `d_j` is the time j actually holds a slot, counted from dispatch to its end and over all of its attempts. It is the real duration, not the prediction.
- `R_x` is what the targets already holding a slot at `a_x` still have left to run.
- `τ` is the longest gap between dispatcher ticks. It is near 0 here, because every completion nudges the dispatcher.

While x waits, every tick fills every free slot, otherwise x would be picked. So the c slots are idle only between a slot freeing up and the next tick. Every slot-millisecond in `[a_x, s_x)` therefore belongs to `R_x`, to a target in `S_x`, or to such a gap. That gives:

`W_x = s_x − a_x ≤ τ + (R_x + Σ_{j∈S_x} (d_j + τ)) / c ≤ D_run + τ + Σ_{j∈S_x} (d_j + τ) / c`

`D_run` is the longest remaining run among the targets in flight at `a_x`.

- **FIFO** has the same bound with `Δ = 0`: only older targets count.
- **LPT_AGING** costs x at most the work that arrives in the next `Δ_x`. If at most λ targets arrive per ms and none holds a slot longer than `D_MAX`, then `|S_x| ≤ Q(a_x) + λ·Δ_x`, where `Q(a_x)` is the queue length at `a_x`. So the wait is finite and computable for any `w > 0`.
- **The weight is the knob.** A larger `w` shrinks Δ towards FIFO. A smaller `w` widens it towards pure LPT, which packs the makespan better but makes short targets wait longer.
- **Example:** with `P_MAX` = 30 s (an XL target) and `w = 1`, nothing that arrives more than 30 s after x goes first.

**Tested (PRD-11 T3).** `SchedulerPropertiesTest` runs properties through `PropertyCheck`, a seeded plain-JUnit harness with shrinking (CONFLICT_REGISTER N60), against `DispatchModel`, a model of this dispatcher. Each simulated workload has:

- 1–4 slots;
- a window from the cap to the cap + 8;
- ticks on every event (τ = 0) or on a 250 ms, 1 s or 5 s timer alone;
- dyadic weights from 1/64 to 16;
- predictions that are missing, a duration class, or arbitrary;
- real durations ±50 % off the prediction.

The properties:

- **Order:** `select` returns the first `free` of the documented total order, for both policies, and that order never changes while targets wait.
- **The bound:** `c·W_x ≤ c·τ + R_x + Σ_{S_x}(d_j + τ)` holds for every target, nothing from beyond `a_x + Δ_x` starts before x, and the slots in use never exceed c.
- **No priority inversion:** no tick releases a target while a better-ranked one in the window waits, and no free slot is left while the window has targets.
- **SCHED-002:** with no history the prediction is deterministic (case order and map type don't matter), and the bound holds on those predictions.

Planting a bug shows the properties have teeth. Each of these fails a property and is shrunk to a 1–5-target counterexample:

- the aging sign flipped;
- the weight ignored;
- the tie-break reversed;
- the τ terms dropped from the bound.

`LptAgingSchedulerTest` keeps the worked examples. `DispatchPolicyInvariantsTest` checks, against PostgreSQL and for both policies:

- the cap, I7 and dispatch generations through a random walk of claims, completions and lost leases;
- concurrent ticks;
- lease fencing on a retry.

The window must be at least the cap, otherwise a tick could leave a slot idle while targets wait outside it. 500 ≥ 64 holds.

**Outside the bound:**

- A target skipped because a claim, the reaper or a cancel held its row lock (`SKIP LOCKED`). That wait is one tick. Its slot stays empty for that tick: the dispatcher does not promote the next-ranked target in its place, so a lock never causes a priority inversion (`DispatchPolicyInvariantsTest.aLockedPickKeepsItsSlotRatherThanPromotingAWorseRankedTarget`).
- Retry backoff (`not_before`). A retried target keeps its `queued_at`, so it ages from its first arrival.
- Cloud targets, which have their own cap (PRD-09).

## 4. Lease protocol

```mermaid
sequenceDiagram
  participant W as Worker
  participant A as API
  participant D as DB
  W->>A: claim(targetId, generation)
  A->>D: tx: lock target, check QUEUED & generation & capacity, insert attempt(CLAIMED, hash(token), leased_until=now()+TTL)
  A-->>W: attemptId, leaseToken, caseKeys
  W->>A: start(token)
  loop every heartbeatInterval
    W->>A: heartbeat(token)
    A-->>W: leasedUntil, cancelRequested
  end
  W->>A: complete(token, completionKey, caseResults)
  A->>D: tx: verify active & token & leased_until>now(), insert case_results, set terminal, recompute run, insert run_events (+ NOTIFY)
  A-->>W: 200
  W->>W: ack AMQP message (Stage B)
```

**Worker crash**
1. Heartbeats stop.
2. The reaper runs every 5 s: `SELECT … WHERE status IN ('CLAIMED','RUNNING') AND leased_until < now() FOR UPDATE SKIP LOCKED`.
3. The attempt becomes `ABANDONED` (`LEASE_EXPIRED`) and is kept (`ATTEMPT_ABANDONED`).
4. If the run has a cancel request the target becomes `CANCELLED`. Otherwise, if retries remain (`attempt_count < max_attempts`), it returns to `QUEUED` with `dispatched_at = NULL` and `not_before = now() + backoff` (`TARGET_RETRY_SCHEDULED`); otherwise it becomes `INFRA_ERROR`.
5. The dispatcher re-dispatches it with a new generation, and the broker's redelivery of the old message is rejected as `stale-dispatch`.

**Lost dispatch** (PRD-04 T4, CONFLICT_REGISTER N17): the same pass also locks `QUEUED` targets whose `dispatched_at` is older than the dispatch timeout, i.e. whose message was dead-lettered or lost on the way back from the retry queue. They are undispatched so the dispatcher sends a new generation (`TARGET_RETRY_SCHEDULED`, reason `DISPATCH_TIMEOUT`), or end `INFRA_ERROR` (`WORKER_LOST`) once `max_attempts` of its dispatches went unclaimed in total (`dispatch_generation − attempt_count`; a claimed dispatch doesn't reset the count, so the limit is per target, not consecutive). The timeout must be longer than the longest legitimate queue wait; with more cap than worker slots a message can wait for a free slot, and a redispatch then is harmless (the old message gets `409`) but counts toward that limit.

**Lock order (PRD-04 T6):** every transaction that changes a target locks it before its run, and takes the run's `FOR UPDATE` lock **before its first `run_events` insert**. Each insert takes `FOR KEY SHARE` on the run through the foreign key, so asking for `FOR UPDATE` afterwards is a lock upgrade; two completions of one run did exactly that and PostgreSQL aborted one with `deadlock detected` (found by the T6 crash tests, regression test `ConcurrentCompletionTest`). Claim, complete, cancel and the reaper follow the rule; the dispatcher and `start` only ever take the shared lock.

**Late callback:** an old worker that wakes up (for example after `SIGSTOP`/`SIGCONT`) and calls `complete` gets `410 lease-expired`. It is logged with the attempt ID. Nothing is overwritten.

## 5. Invariants (checked by the PRD-10 validator; DB-enforced where possible)

| ID | Invariant | Enforcement |
|---|---|---|
| I1 | At most one active (`CLAIMED`/`RUNNING`) attempt per target | partial unique index |
| I2 | Terminal run, target and attempt statuses never change | conditional `UPDATE … WHERE status IN (non-terminal)` plus tests |
| I3 | `attempt_no` is 1..n per target with no gaps | `UNIQUE(target_id, attempt_no)` plus a validator query |
| I4 | A terminal target with status P/F/T has exactly one attempt with the same status; no case results exist on `ABANDONED` attempts | completion transaction plus validator |
| I5 | Active sessions never exceed `global_max_sessions` | dispatcher lock plus claim re-check; sampled by the validator |
| I6 | Run status equals the truth-table result of its target statuses | recomputed in every target-terminal transaction |
| I7 | Every committed `QUEUED` target is eventually dispatched (outbox row present until published) | outbox plus dispatcher |
| I8 | Every run reaches a terminal state within `max_attempts × (lease_ttl + max_backoff) + suite timeout`, or shows up in the `stuck_runs` operator query | reaper plus validator |
| I9 | A quality outcome of `PASS` never coexists with a missing or `INFRA_ERROR` required target | evaluator plus tests |

## 6. Default timings

These are starting values to tune with evidence, not claims. The full PRD-04 list, with where each one is configured and the failure bounds they produce, is in `docs/RUNBOOK.md` §1–§2.

| Setting | Default |
|---|---|
| Lease TTL | 30 s |
| Heartbeat interval | 10 s |
| Reaper interval | 5 s |
| Max attempts | 3 |
| Retry backoff | 2 s × 2ⁿ⁻¹ after the n-th attempt (2 s, 4 s, 8 s …), max 60 s, ±20 % jitter |
| Dispatch timeout (lost message) | 5 min |
| Dispatcher tick | 250 ms |
| Outbox poll | 500 ms, batch of 100 |
| SSE ping | 15 s |
| UI polling fallback | 5 s |
| Artifact retention | 7 days; purge and orphan sweep hourly, orphan grace 1 h (PRD-06 FR-6) |
| Process kill grace | 10 s (`SIGTERM` → `SIGKILL` on the Playwright process group) |

## 7. Smart sharding (PRD-11)

- **What it does:** a run can ask for `sharding: {mode, shards: 1..4}`.
  - The API creates `shards` targets per engine (`local:<engine>:<i>`).
  - It records which cases each shard runs in `target_case_assignments`, written once with the target.
  - Every case is assigned to exactly one shard of its engine (test SHD-001).
  - A BrowserStack target is one paid session and is never split.
  - Asking for more shards than the suite has cases is `400`.
- **Modes** (`ShardPlanner`):
  - **`PLAYWRIGHT_NATIVE`** is Playwright's own `--shard=i/n` and the baseline.
    - With `fullyParallel: true` it splits by test, not by file (CONFLICT_REGISTER N56). Playwright 1.65.1's `filterForShard` then gives contiguous slices of the test order: ⌊c/n⌋ tests each, and one more for each of the first `c mod n` shards.
    - The API applies that rule to the manifest order (`test_cases.position`) and records the result.
    - `worker/test/shard-split.test.ts` asks the pinned Playwright (`--list --shard`) for every suite and 1–4 shards, and checks that the manifest order is Playwright's order.
    - The worker runs the shard with `--grep` over every case of the suite plus `--shard=i/n`. If Playwright ran any case the claim doesn't list, or skipped one it does, the attempt is `INFRA_ERROR` / `CONFIG`. A case is never lost or run twice silently.
  - **`DURATION_BALANCED`** is greedy LPT bin-packing.
    - Cases are sorted by predicted duration, longest first. Each prediction is the case's own p50, the manifest, the suite median or the default (§FR-1).
    - Each case goes to the lightest shard, found with a min-heap on (load, cases so far, index), in O(c log c + c log s).
    - The case count in the key keeps zero-ms predictions from leaving a shard empty.
    - Graham's bound holds: makespan ≤ (4/3 − 1/(3m))·OPT. `ShardPlannerTest` checks it against brute force on small suites.
- **How a shard runs its cases:** the claim's `caseKeys` are the target's assignments and `shard` says `{mode, index, count}`.
  - For `DURATION_BALANCED` the worker builds `--grep` from the manifest tags of exactly those cases (allowlisted, escaped). The grep string never comes from a client.
  - A completion must report exactly the claimed cases (`422` otherwise).
- **Rerun failed cases (FR-4):** `scope: FAILED_CASES` looks at each target that ended `FAILED`, `TIMED_OUT` or `INFRA_ERROR`.
  - It takes that target's last attempt. If the attempt reported results, its `FAILED` and `TIMED_OUT` cases are taken. If it reported none, every case the target was to run is taken.
  - The cases are merged per engine, across shards, into one unsharded target with those cases as its assignment.
  - Nothing to rerun is `422 invalid-rerun`.
  - `ALL` and `FAILED_TARGETS` copy each chosen target with its shard and its assignment.

## 8. Observability (PRD-03 → PRD-12)

- **PRD-03:** structured JSON logs (Logback JSON encoder in the API, pino in the worker), with `runId`, `targetId`, `attemptId`, `workerId` and `traceId` on every line.
- **PRD-04:** `traceparent` is stored on the outbox row and copied into the AMQP headers.
- **PRD-12 traces** (CONFLICT_REGISTER N67):
  - The OpenTelemetry Java agent instruments the API's HTTP server and clients.
  - The OTel Node SDK runs in the worker, and a Playwright reporter in its child process.
  - All of them export OTLP to the Collector, which drops health-check noise, scrubs secret-shaped attributes and sends traces to Jaeger.
  - The agent's JDBC, Spring-scheduling and RabbitMQ instrumentation is off. The dispatch loops would otherwise flood Jaeger with root spans, and the outbox hop crosses a database row, which no auto-instrumentation can follow. That hop is traced by hand:
    - `POST /runs` stores its traceparent on the run (`runs.traceparent`);
    - the dispatcher's `dispatch` span continues it and stores its own on the outbox row;
    - `amqp publish` continues that and puts its own in the AMQP header.
  - Expected trace: `POST /runs` → `dispatch` → `amqp publish` → `amqp consume` → `attempt.execute` (with the worker's API calls as children) → `playwright.run` → one `playwright.case` span per test result.
  - Without the `obs` profile nothing is exported, and the same traceparents still give every log line of a run one trace ID.
- **PRD-12 metrics:** read from PostgreSQL every 5 s by one poller (`TestgridMetrics`), so a scrape never touches the database. They go Micrometer → `/actuator/prometheus` (management port) → Prometheus → a provisioned Grafana dashboard (JSON committed). Metrics:
  - `testgrid_queue_wait_seconds` (histogram)
  - `testgrid_attempt_duration_seconds` (histogram)
  - `testgrid_attempts_total{status}`
  - `testgrid_active_sessions`, `testgrid_session_cap` and `testgrid_dispatched_unclaimed`
  - `testgrid_outbox_unpublished` and `testgrid_outbox_oldest_age_seconds`
  - `testgrid_reaper_reclaimed_total`
  - `testgrid_dlq_depth`
  - `testgrid_sse_clients`
  - Spring's `http_server_requests_seconds` (RED)
- **Alert rules (example only, no paging):** outbox lag over 30 s, DLQ depth above 0, active sessions above the cap.

## 9. Deployment topology (local)

- **Two Compose networks**
  - `edge`: web and API public port
  - `internal: true`: db, mq, workers, demo-shop, API worker port, observability
- Only `web` and the API public port are bound, to `127.0.0.1`.
- The worker reaches only the demo-shop (and BrowserStack hosts when that executor is enabled). With BrowserStack enabled, the API also calls `api.browserstack.com` to read session metadata (PRD-09 FR-5); without credentials it calls nothing.
- Profiles:
  - `default`: db, api, web, demo-shop, worker, and rabbitmq from PRD-04 (CONFLICT_REGISTER N14: dispatch needs the broker, so a separate `queue` profile would leave targets queued forever)
  - `obs`: collector, prometheus, grafana, jaeger
  - `s3`: S3-compatible store (optional)
  - `chaos`: chaos runner

## 10. Security boundary

- Workers execute only checked-in suites against the allowlisted demo origin, inside a non-root container with resource limits.
- No public `targetUrl`, code string, Docker socket mount or untrusted repository runner exists in core scope.
- Arbitrary user code would need a new sandbox design and threat model first.

## 11. Measurement fields

**Recorded:** `queued_at`, `dispatched_at`, `claimed_at`, `started_at`, `finished_at`, `worker_id`, `attempt_no`, `engine`, `shard_index`, `error_class`, `commit_sha`, `suite_revision`.

**Derived:**
- queue wait = `claimed_at − queued_at`
- dispatch latency = `dispatched_at − queued_at`
- execution time = `finished_at − started_at`
- makespan = last finish − first queued
- utilization = busy seconds ÷ (workers × wall-clock time)

No number appears in any document before a benchmark has produced it.

## 12. When to write an ADR

Add an ADR to `docs/decisions/` whenever any of these change: queue technology, data model, API version, lease behaviour, dispatch or scheduling ownership, artifact store, auth model, observability backend or cloud integration.

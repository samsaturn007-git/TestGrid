# Interview defence: questions and answers

The 16 questions from [`PORTFOLIO_PLAYBOOK.md`](../PORTFOLIO_PLAYBOOK.md). Each has a short answer, then where to point: the code that does it and the evidence that shows it. Paths are relative to the repository root. Rehearse them in your own words; don't recite them.

### 1. What exactly are the failure guarantees?

Delivery is **at-least-once**, and the **database transition is exactly-once**: a target ends in exactly one terminal state with one counted attempt. External execution is **not** exactly-once: a worker cut off from the API for longer than its 30 s lease can still be running when the retry starts. Its late `complete` is refused with `410`, so only one result is recorded. Every run reaches a terminal state within `max_attempts × (lease_ttl + max_backoff) + suite timeout` (I8), or `make stuck-runs` lists it.

- Code: `api/src/main/java/dev/testgrid/api/internal/AttemptService.java`, `…/dispatch/Reaper.java`
- Evidence: [RUNBOOK §1](../RUNBOOK.md) ("What holds", "What is not guaranteed"), [chaos scoreboard](../evidence/chaos/2026-12-07/scoreboard.md)

### 2. Why a transactional outbox? Where can messages be lost or duplicated?

Without one, "commit then publish" loses the message if the API dies between the two steps. "Publish then commit" sends a message for a row that may roll back. With an outbox, the dispatcher writes `outbox_events` in the same transaction as `dispatched_at` and the new generation, and a publisher sends them later with publisher confirms.
- **Duplicates.** If the API dies after the broker confirmed but before the row is marked published, the row is sent again with the same `messageId` and generation. The claim fences the copy: one `409`.
- **Losses.** The broker can still drop a message, for example a dead-letter move during a broker crash. The dispatch timeout catches that: a `QUEUED` target dispatched too long ago is undispatched and gets a new generation.

- Code: `…/dispatch/OutboxRepository.java`, `…/dispatch/OutboxPublisher.java`, `…/dispatch/Dispatcher.java`
- Evidence: `api/src/test/java/dev/testgrid/api/crash/PublishCrashTest.java`, [ADR-004](../decisions/ADR-004-dispatch-ownership.md)

### 3. What happens when a worker completes, then crashes before acknowledging?

The completion committed, so the target is terminal. The broker redelivers the unacked message. The restarted worker's claim finds a terminal target and gets `409 stale-dispatch`, and the worker acks the message. No second attempt runs.

- Code: `worker/src/consumer.ts`, `…/internal/AttemptRepository.java`
- Evidence: `AckCrashTest.java`, chaos drill D4 (`d04-complete-before-ack-crash`, 10/10)

### 4. How do the lease token and generation stop a zombie worker?

Two fences.
- **Generation.** Every dispatch increments `dispatch_generation`, and a claim must name the current one, so an old message can't start a second attempt.
- **Lease token.** The claim returns a random token. The API stores only its sha256, and `start`, `heartbeat` and `complete` must present it while `leased_until > now()` on the **database** clock. Once the reaper has abandoned the attempt, the old worker's calls fail with `410 lease-expired`, so it can't overwrite the newer attempt's result.

- Code: `…/internal/AttemptRepository.java` (claim, `lease_token_hash`), `…/dispatch/ReaperRepository.java`
- Evidence: chaos drill D7 (`d07-zombie-worker`: `SIGSTOP`, reassign, `SIGCONT`, `410`), [D7 by hand](../evidence/raw/prd-10/d7-by-hand.txt), [ARCHITECTURE §4](../ARCHITECTURE.md)

### 5. Why `FOR UPDATE SKIP LOCKED`? What would go wrong with `SELECT` then `UPDATE`?

A plain `SELECT` and then an unconditional `UPDATE` is a race. Two claimers both read the target as `QUEUED`, and both insert an attempt. That breaks I1 (one active attempt per target) and can push sessions past the cap. Locking the row closes the race:
- **`FOR UPDATE`** makes the second transaction wait. When it gets the row, PostgreSQL re-checks it, sees it is no longer `QUEUED`, and moves on. That alone keeps correctness.
- **`SKIP LOCKED`** adds liveness: the reaper and the dispatcher skip rows another transaction holds instead of queueing behind it.

As a backstop, the partial unique index on active attempts enforces I1 even if the code is wrong.

- Code: `…/dispatch/DispatchRepository.java`, `…/dispatch/ReaperRepository.java`, `…/internal/AttemptRepository.java`
- Evidence: [mutation test](../evidence/raw/prd-03-skip-locked-mutation.txt). With `SKIP LOCKED` removed, the six concurrency tests still pass, which shows `FOR UPDATE` is what keeps correctness. Only the "doesn't wait for a locked row" test fails, with a timeout.

### 6. Why does the DB dispatcher own ordering instead of RabbitMQ? What does it cost?

If every queued target went straight to RabbitMQ, the queue would hold the whole backlog in FIFO order, and a scheduling policy could no longer change anything. Instead the dispatcher releases at most `cap − active − dispatched_unclaimed` targets per tick. So the broker queue stays at most the cap, the policy decides order, and the cap is enforced under one advisory lock.
- **Cost:** a central loop, up to one 250 ms tick of latency (measured: [dispatch latency](../evidence/raw/prd-04-dispatch-latency.txt)), and one more thing to keep healthy.

- Code: `…/dispatch/Dispatcher.java`, `…/dispatch/Scheduler.java`
- Evidence: [ADR-004](../decisions/ADR-004-dispatch-ownership.md), `CapTest.java`, invariant I5 in every drill

### 7. How do SSE reconnects avoid a stale UI? Why both `LISTEN/NOTIFY` and a table?

Events are rows in `run_events` with increasing ids. Each SSE send reads `WHERE id > last`. A reconnect sends `Last-Event-ID`, so the stream replays exactly what was missed.
- `NOTIFY` only says "look now". It is lost if no connection is listening, so it can't be the source of truth; the table is.
- After a reconnect of the listener connection, every stream re-reads, so a missed `NOTIFY` costs latency, not data.

- Code: `api/src/main/java/dev/testgrid/api/events/RunEventStreams.java`
- Evidence: `RunEventStreamTest` (9 tests), [PRD-05](../evidence/PRD-05.md)

### 8. Why separate `TIMED_OUT`, `INFRA_ERROR` and product failures, all the way to exit codes?

They call for different actions. A product failure blocks the merge (exit **1**). Infrastructure trouble or a missed deadline means "we don't know" (exit **2**): retry, never deploy, and never count it as a pass. A bad token or suite is the caller's mistake (exit **3**). If they shared one code, a broken grid would look like a broken product, or the reverse.

- Code: `cli/src/`, `…/quality/QualityEvaluator.java`
- Evidence: [gate scenarios](../evidence/raw/prd-08-gate-scenarios-local/results.txt), invariant I9, contracts §2.4

### 9. How is fingerprint normalisation designed? What's a collision?

`fp_v1 = sha256("fp_v1|" + errorClass + "|" + first 3 frames + "|" + n(message))`, cut to 16 hex characters and stored with `algo_version`, so a v2 can sit beside it. The message is redacted first, then normalised. Normalisation cuts Playwright's call log (which grows with timing), drops URL query strings, and replaces UUIDs, timestamps, temp paths, long hex runs and digit runs with placeholders. It repeats until nothing changes, so normalising twice gives the same text. Frames carry a path and a function name, never a line number.
- **Collision:** two different bugs normalise to the same string and share a group. You'd notice it as a group whose occurrences span unrelated cases, or whose error texts differ in a meaningful way.
- **The opposite failure:** one bug splits across groups, because a volatile token wasn't stripped.

- Code: `…/failure/FingerprintV1.java`, `…/failure/FailureRules.java`
- Evidence: [failure-eval.md](../evidence/data/failure-eval.md) (confusion matrices), contracts §8

### 10. What stops quarantine from hiding real bugs?

- Every quarantine expires within 30 days (a DB `CHECK`).
- Every one is audited, and rows can't be deleted or edited (a trigger).
- At most `maxActive` are active.
- A quarantined failure still appears in the gate report as `QUARANTINED_FAIL`.
- `AUTO` mode needs `FLAKY` with at least 10 observations, and the default is `SUGGEST`: a person decides.

- Code: `…/quarantine/QuarantineService.java`, `V15__quarantines.sql`
- Evidence: gate scenarios `quarantined` (exit 0, with the failure listed) and `expired` (exit 1), [PRD-08](../evidence/PRD-08.md)

### 11. LPT: complexity, its worst-case bound, when it loses to FIFO, and how aging bounds starvation

- **Complexity.** Picking k targets from a window of n is a heap: O(n + k log n).
- **Shard planning** is LPT bin-packing (sort, then assign each case to the least-loaded shard with a min-heap): O(n log n). Graham's bound is makespan ≤ (4/3 − 1/(3m))·OPT, which `ShardPlannerTest` checks against brute force.
- **When it loses.** With equal durations it changes nothing, and at cap 1 it can't change the makespan. It always makes the typical wait longer, because long runs go first. The benchmark found that median waits rose by 48 % to 279 %.
- **Aging.** The score is `p + w·(t − a)`. This reduces to a fixed key `a − p/w`, so nothing that arrives more than `(P_MAX − p_x)/w` after x can start before it. That bounds x's wait.

- Code: `…/dispatch/LptAgingScheduler.java`, `…/run/ShardPlanner.java`
- Evidence: [ARCHITECTURE §3](../ARCHITECTURE.md) (the proof), `SchedulerPropertiesTest`, [RESULTS.md](../benchmarks/RESULTS.md) ("Where it didn't help")

### 12. How does duration-balanced sharding work? Why is Playwright's native sharding the baseline?

The API predicts each case's duration: its own p50 history, else the manifest, else the suite median, else a default, and the label says which source was used. It then packs the cases with LPT into k shards and sends each shard its exact case list.
- **Why the baseline:** Playwright's `--shard` is what a team would use without TestGrid. It splits contiguous slices, so it can't balance.
- **Result:** at 3 shards it put both 30 s cases in one shard and took 70.0 s. The balanced split took 41.0 s.

- Code: `…/run/ShardPlanner.java`, `…/duration/DurationModel.java`
- Evidence: [RESULTS.md](../benchmarks/RESULTS.md), experiment B

### 13. Follow one trace through the system. How does context cross AMQP?

1. The Java agent traces `POST /runs`.
2. The run stores the request's `traceparent`.
3. The dispatcher, on a loop thread outside the request, continues that context by hand. It writes the `traceparent` into the AMQP message headers.
4. The worker extracts it on consume, wraps claim, start, heartbeat and complete in spans, and passes `TRACEPARENT` to Playwright.
5. The worker's reporter makes one span per test.

The agent's own RabbitMQ and JDBC spans are off: the 250 ms loops would flood Jaeger with root spans, and the outbox hop would break the trace.

- Code: `…/common/Traceparent.java`, `…/dispatch/OutboxPublisher.java`, `worker/src/telemetry.ts`, `worker/src/otel-reporter.ts`
- Evidence: [trace tree](../evidence/prd-12/trace-tree.txt), [Jaeger screenshot](../evidence/prd-12/prd-12-jaeger-trace.png), CONFLICT_REGISTER N67

### 14. What happens if PostgreSQL, the broker or the artifact store is down?

- **PostgreSQL** (D9): `/readyz` turns `503`. Claims and heartbeats fail and workers retry. Once the database is back, leases are judged on its clock, and runs finish (recovery median 32.3 s).
- **Broker** (D5): the database holds leases, so running attempts continue. Lost acks are redelivered and fenced, and unpublished outbox rows wait (median 43.5 s).
- **Artifact store** (D8): uploads are refused and logged as `ARTIFACT_STORE` warnings, results are still recorded, and the attempt never fails because of evidence (median 12.3 s).

- Evidence: [chaos scoreboard](../evidence/chaos/2026-12-07/scoreboard.md), CONFLICT_REGISTER N52 and N53

### 15. Which local WebKit vs real Safari differences matter?

Playwright's WebKit is a Linux build of the engine. It does not have Safari's macOS or iOS integrations: fonts, media codecs, Apple Pay, ITP and storage partitioning details, GPU compositing and real-device timing all differ. It catches engine-level layout and JavaScript differences, but it isn't Safari sign-off. Real Safari needs real Apple hardware or a cloud provider, which is the BrowserStack path (partial, see the feature matrix).

- Evidence: [FEATURE_MATRIX.md](../FEATURE_MATRIX.md), [SETUP.md](../SETUP.md) engine notes

### 16. What would you change for a real multi-tenant SaaS?

- Real tenancy: `project_id` in every key and index, row-level security, and `CallerScope` resolved from the token.
- User identities with SSO instead of environment tokens, and the dashboard's token taken out of the HTML.
- Per-tenant quotas and fair scheduling, which LPT alone doesn't give.
- Several API instances; the loops are already advisory-locked and `SKIP LOCKED`, but this hasn't been tested.
- An object store with lifecycle rules, signed images and SBOMs per release, and paging alerts.

- Evidence: [ADR-007](../decisions/ADR-007-api-authentication.md), [FEATURE_MATRIX.md](../FEATURE_MATRIX.md) "Scale limits"

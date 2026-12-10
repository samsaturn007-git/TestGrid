# Load baseline (PRD-12 FR-7, T5)

**Measured on 2026-12-10** with `bash load/run-baseline.sh bench/results/load-2026-12-10`. The raw k6 JSON (gzipped), k6 summaries, SQL results and the environment are in [`bench/results/load-2026-12-10/`](../../bench/results/load-2026-12-10/).

These numbers describe this machine and these settings only. They are not a capacity claim.

## Environment

| | |
|---|---|
| Host | Mac16,12, Apple M4 (10 cores), 16 GiB RAM, macOS 27.2.1 (arm64) |
| Docker | OrbStack, engine 29.8.2, VM with 10 CPUs and 7.8 GiB |
| Limits | api 768 MiB / 1.5 CPU, postgres 512 MiB / 1 CPU, rabbitmq 512 MiB / 1 CPU, each worker 1.5 GiB / 1.5 CPU (`docs/OPERATIONS.md` §1) |
| Profile | default, obs off (the Java agent disabled) |
| Load generator | k6 2.4.0 (`grafana/k6@sha256:d41bb79c…`), run in Docker on the Compose `edge` network, so no host port forwarding is in the path; hardened (`--read-only`, no capabilities, 1 GiB) |
| Commit | `env.json` records it, plus whether the tree was dirty (it was: T5 itself was uncommitted) |

**Settings for the run**, all restored afterwards:
- the per-token rate limits are off (`0`), or the create scenario would measure the limiter;
- the SSE cap is 150 streams and the stream lifetime is 45 s;
- the API and broker workers run in **noop** mode: `TESTGRID_WORKER_TEST_MODE=noop`, local profile only, no browser, every case reported `PASSED`. There are 2 workers with 2 slots each, and `global_max_sessions = 3`.

## 1. API create and list (`load/k6/api.js`)

The test ran two constant-arrival-rate scenarios for 60 s, each request with the admin token:
- `POST /runs` at 10/s;
- `GET /runs?limit=20` at 40/s.

| Scenario | Requests | Failed | p50 | p95 | p99 | max |
|---|---|---|---|---|---|---|
| create (`POST /projects/{id}/runs`, 202) | 601 | 0 | 3.3 ms | 6.5 ms | 10.7 ms | 83.9 ms |
| list (`GET /runs?limit=20`, 200) | 2,400 | 0 | 0.83 ms | 2.2 ms | 4.2 ms | 59.1 ms |

That is 3,001 requests at 50.0/s, and every check passed. The thresholds (create p95 < 500 ms, list p95 < 300 ms, errors < 1 %) have a lot of headroom at this rate.

The test does not find the knee: the rates are a baseline, not a stress test. Raise `CREATE_RATE` and `LIST_RATE` to look for one.

## 2. Orchestration throughput with noop workers (`load/k6/burst.js`)

The test created 300 runs as fast as 10 k6 clients could: 300 `POST`s in 0.66 s (456/s), p95 58.5 ms. It then measured, in PostgreSQL, how long dispatch → claim → start → complete took with no browser cost:

| Measure | p50 | p95 | p99 | max |
|---|---|---|---|---|
| queue wait (target queued → claimed) | 4,945 ms | 9,354 ms | 9,740 ms | 9,834 ms |
| claim → finished (start, complete, aggregate) | 5.0 ms | 20.2 ms | 61.9 ms | 86.4 ms |
| run queued → finished | 4,950 ms | 9,358 ms | 9,745 ms | 9,839 ms |

**Throughput.** All 300 runs `PASSED`, one attempt each, in a makespan of **10.5 s**, so **28.6 runs/s** with the cap at 3 sessions.

**What limits it.** An attempt holds its slot for about 5 ms. The queue wait comes from dispatch, which releases at most the free cap each tick and publishes through the outbox. The orchestration overhead per attempt is small, and the global cap is what bounds throughput, by design (ARCHITECTURE §3).

**Run to run.** The same script run earlier the same day on the same machine measured 300 runs in 6.6 s (45.3 runs/s) and claim → finished p50 4.9 ms / p95 23.4 ms. Its files were replaced by this run, and its console output is quoted here. The claim path is stable, and the makespan varies with how ticks and publish batches line up. Repeat the run before comparing two settings.

## 3. SSE fan-out (`load/k6/sse.js`)

The test opened 100 subscribers on the event stream of one live run (checkout-smoke on real Chromium, a real worker), all at once, and kept them open until the 45 s stream lifetime ended each response.

| Measure | Result |
|---|---|
| streams answered `200` | 100 / 100 (`http_req_failed` 0 %) |
| time to first byte | p50 287 ms, p95 383 ms, max 384 ms |
| subscribers that received `RUN_FINISHED` | 100 / 100 |
| live events per subscriber (after the `RESYNC`) | 11 for every subscriber |
| distinct last-three event ids across subscribers | 1 (`43504,43505,43506`): no subscriber missed the end of the run |

This shows 100 concurrent subscribers on this stack receive the same complete live sequence. It doesn't measure per-event delivery latency, because stock k6 reads a response only once it ends.

## Reproduce

```bash
make up
```

```bash
bash load/run-baseline.sh bench/results/load-$(date -u +%Y-%m-%d)
```

The local profile is needed (`TESTGRID_PROFILE=local`) for the noop workers. Knobs: `DURATION`, `CREATE_RATE`, `LIST_RATE`, `BURST_RUNS`, `CLIENTS`, `NOOP_WORKERS` and `NOOP_SLOTS`. The script stops the obs services if they run, and restores the API and worker settings when it exits.

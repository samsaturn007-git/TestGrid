# chaos

PRD-10's chaos lab: fault drills against the local Compose stack, each checked automatically and repeatable. **Local profile only**, behind the chaos gate: `TESTGRID_PROFILE=local` in `.env` and `TESTGRID_CHAOS=enabled` (CONFLICT_REGISTER N46). `make chaos` sets the second for the services it starts.

```bash
make chaos DRILL=d02 REPEAT=10     # one drill, ten times
make chaos-all                     # every drill, ten times (REPEAT=… to change)
node chaos/src/main.ts --list      # the catalogue, with each fault and expectation
```

## How a drill runs

Each drill in `drills/` is `setup → inject → wait → validate → teardown`, and teardown always runs.

- **Injecting a fault:** with Docker (`docker compose kill -s SIGKILL worker`, `restart rabbitmq`), with the PRD-04 fault points (`TG_FAULT_WORKER=after_claim`), or through the API's internal chaos hooks (contracts §7).
- **Marking it:** every fault is recorded on the run as a `FAULT_INJECTED` event, on the database clock (N48). Recovery time runs from that marker to the run's finish.
- **Waiting:** always on a condition, with a deadline taken from the default timings (ARCHITECTURE §6). Never on a fixed sleep.
- **Validating:** reads what the database says: attempts, events, heartbeats and outbox rows.
- **Between iterations** the runner resets without deleting anything (N49): services healthy, faults disarmed, leftover chaos runs cancelled, no run active. The seed changes with each iteration.

How the runner reaches the stack: the hooks are called with `curl` inside the API container, so the worker token never leaves it and no internal port is published. SQL runs through `psql` in the postgres container, and the public API on `127.0.0.1`.

## Drills

| Drill | Fault | Expected |
|---|---|---|
| `d01-worker-kill-claimed` | the worker SIGKILLs itself right after its claim (`after_claim`) | attempt 1 `ABANDONED` (`LEASE_EXPIRED`) and kept; a replacement attempt decides the target |
| `d02-worker-kill-running` | SIGKILL to the worker mid-suite, after its first heartbeat | same, and the abandoned attempt keeps its heartbeats and events (N50) |
| `d03-duplicate-delivery` | the dispatch message published 3 more times, unchanged | one attempt, one claim, one finish; every copy acked |
| `d04-complete-before-ack-crash` | SIGKILL after an accepted completion, before the ack | the redelivery is acked as terminal; one attempt; the result never changes |
| `d05-broker-restart` | `restart rabbitmq` with one run RUNNING and one queued | no target lost; every run terminal; every dispatch row published |
| `d06-api-restart` | `restart api` while an attempt heartbeats | readiness goes down and back; the lease resumes (heartbeats after the restart) or expires honestly; the run finishes consistently |
| `d07-zombie-worker` | two workers; the one holding the lease is frozen (`docker pause`, every process in the container) past its lease, then thawed | the reaper abandons attempt 1, the other worker runs attempt 2; the zombie's late callback is refused (`410 lease-expired`) and logged with its attempt id; attempt 2 decides the target (CHAOS-003) |
| `d08-artifact-store-down` | the API's artifact store made unwritable during a failing run | results recorded; no artifact stored (N52); one `ARTIFACT_STORE` warning per refused upload |
| `d09-postgres-restart` | `restart postgres` while an attempt heartbeats | `/readyz` goes `503` and back (N53) while the API process keeps running; no contradictory state |
| `d10-browser-launch-failure` | every browser launch fails (`TG_FAULT browser_launch`) | `INFRA_ERROR (BROWSER_LAUNCH)` within the attempt budget, classified as the environment, never a product defect |

On macOS, `make chaos` runs the runner under `caffeinate -i`, so the Mac doesn't idle-sleep mid-drill. A sleeping host freezes the Docker VM, and the drill fails for a reason that has nothing to do with TestGrid. That happened during the first D6–D10 run (2026-12-04): OrbStack's VM log shows the host asleep from 04:18 to 05:30 local time.

D7 uses `docker pause` rather than `kill -s SIGSTOP`: the worker's PID 1 is `tini` (Compose `init: true`), and a stopped `tini` would leave the worker itself running.

## Invariants (FR-3)

`src/validate.ts` checks I1–I9 (ARCHITECTURE §5) against the whole database, **before** every iteration (after the reset) and **after** its teardown. Each check returns `{invariant, ok, violatingRows}`, and a violating row names the run, target or attempt involved. An iteration passes only if the drill's own checks pass **and** every invariant holds afterwards. A violation that was already there shows up in the "before" result, so it isn't blamed on the drill.

| | What is checked |
|---|---|
| I1 | no target has two `CLAIMED`/`RUNNING` attempts |
| I2 | no terminal run, target or attempt changed status during the drill (snapshot compared); no target or run finished twice (events); `finished_at` is set exactly when the status is terminal |
| I3 | attempt numbers are 1..n per target, without gaps |
| I4 | a `PASSED`/`FAILED`/`TIMED_OUT` target has exactly one attempt with that status; no case results on an `ABANDONED` attempt |
| I5 | active attempts ≤ `global_max_sessions` (sampled) |
| I6 | every run's stored status equals the truth table of its targets (contracts §2.3, the same rule as `RunAggregate`) |
| I7 | no dispatch row left unpublished for 2 minutes; every open dispatched target has its dispatch row |
| I8 | no unfinished run past `max_attempts × (lease_ttl + 60 s) + suite timeout`. This is stricter than I8's wording: a run listed by the stuck-runs query still fails here |
| I9 | no quality `PASS` with a required target missing or `INFRA_ERROR` |

`make chaos-selftest` proves each check can fail. It copies the database into a throwaway database (`tg_chaos_selftest`) and checks the copy is clean. It then plants one violation per invariant in the copy, with triggers bypassed and the I1 unique index dropped (in the copy only), asserts that every check flags its own planted row, and drops the copy. The stack's own data is only read.

## Report (FR-4, FR-5)

Every `make chaos` writes `docs/evidence/chaos/<date>/` (`<date>-2`, `-3`… for later runs that day):

- `scoreboard.md`: passes per drill, invariant results, whether every repeat gave the same invariant result (AC-4), median and max recovery time, each failure with its cause, and the environment (CPU, RAM, OS, Node, Docker, commit, timings);
- `results.json`: everything above, plus every iteration's checks and its invariants before and after;
- `iterations/<drill>/<n>/`:
  - `log.txt`: the runner's lines, plus the API and worker log lines that mention the iteration's runs or attempts;
  - `timeline.json`: the runs' events, `FAULT_INJECTED` included;
  - `invariants.json`.

## In the dashboard (T5)

With chaos enabled, the dashboard has a **Chaos** entry (`/chaos`). It lists the reports and shows one at `/chaos/<id>`: the scoreboard, the failures with their causes, every iteration with links to its runs, and the environment. On a run's timeline each `FAULT_INJECTED` marker appears as a red line across the attempt tracks, and as a text line under the target ("Fault injected at 12:21:32: freeze-worker (d07-zombie-worker #1)").

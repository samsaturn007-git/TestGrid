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

The I1–I9 validator and the scoreboard files arrive in T4.

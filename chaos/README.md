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

D6–D10, the I1–I9 validator and the scoreboard files arrive in later PRD-10 tasks.

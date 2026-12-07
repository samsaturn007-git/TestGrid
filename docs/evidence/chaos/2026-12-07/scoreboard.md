# Chaos scoreboard 2026-12-07

Command: `make chaos DRILL=all REPEAT=10`  
From 2026-12-07T12:40:53.053Z to 2026-12-07T13:53:10.609Z (UTC).

| Drill | Passed | Invariants after (I1–I9) | Same result every repeat | Recovery median | Recovery max |
|---|---|---|---|---|---|
| `d01-worker-kill-claimed` | 10/10 | all held | yes | 37.4 s | 38.4 s |
| `d02-worker-kill-running` | 10/10 | all held | yes | 78.4 s | 78.7 s |
| `d03-duplicate-delivery` | 10/10 | all held | yes | 2.3 s | 2.3 s |
| `d04-complete-before-ack-crash` | 10/10 | all held | yes | 2.4 s | 2.5 s |
| `d05-broker-restart` | 10/10 | all held | yes | 43.5 s | 44.8 s |
| `d06-api-restart` | 10/10 | all held | yes | 32.4 s | 32.5 s |
| `d07-zombie-worker` | 10/10 | all held | yes | 75.6 s | 79.2 s |
| `d08-artifact-store-down` | 10/10 | all held | yes | 12.3 s | 12.6 s |
| `d09-postgres-restart` | 10/10 | all held | yes | 32.3 s | 32.4 s |
| `d10-browser-launch-failure` | 10/10 | all held | yes | 2.2 s | 2.3 s |

Recovery runs from the `FAULT_INJECTED` marker to the run finishing, both on the database clock.

## Failures

None.

## Environment

| | |
|---|---|
| CPU | Apple M4, 10 cores |
| RAM | 16 GiB |
| OS | Darwin 27.2.0 (arm64) |
| Node | v26.13.1 |
| Docker | 29.8.2 (linux/arm64) |
| Docker engine | orbstack: 10 CPUs, 8392671232 bytes |
| Commit | d3ddf2f (with uncommitted changes) |
| Timings | lease 30 s, heartbeat 10 s, reaper 5 s, backoff 2 s × 2ⁿ⁻¹ ±20 % (max 60 s), max attempts 3 |

Raw data: `results.json`, and per iteration `iterations/<drill>/<n>/` with `log.txt`, `timeline.json` and `invariants.json`.

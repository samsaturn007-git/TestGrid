# Evidence — PRD-10

**PRD:** `prds/PRD-10-chaos-and-recovery.md`  
**Branch / commits:** `prd-10/chaos-lab`. Tracker start `a4c4010`; kickoff rulings `5b116ca`; T1 `d2d01af`, `063e3c9`, docs `a848e10`; T2 `2831165`, `8948f1a`, `6c04f72`; T3 `decc0de`, `82d8002`, docs `33362da`; T4 `e9675e7`, `d1564f3`, `e4704d3`; T5 `a1f8ed4`, `d892e5f`, docs `81c1bcc`; T6 this file, the campaign report and the raw outputs; tracker `c0c225b`, `3f794c2`, `3b5b941`, `dfabfd3`, `d3ddf2f` (T1–T5 checked).  
**Reviewer:** the developer (repository owner). Review pending.  
**Date:** 2026-12-07 (UTC)  
**Outcome:** pass. Every drill ran 10 times on the live Compose stack, and all 100 iterations passed with every invariant holding after each one (`docs/evidence/chaos/2026-12-07/`). Every AC is checked below against that run, the tests and a by-hand D7.

Reference machine: Apple M4 (10 cores), 16 GiB, macOS 27.2 (Darwin 27.2.0), OrbStack (Docker 29.8.2, VM 10 CPUs, 8 GiB), Node 26.13.1, JDK 21. **No new dependency**: the runner uses Node itself (`child_process`, `fetch`), and the API uses what it already had. The drills are **live** against the local stack; the validator's self-test is **live** against a throwaway copy of the database; API tests are **live** against Testcontainers PostgreSQL and RabbitMQ; the web and chaos unit tests use fakes.

## Acceptance criteria with evidence

| Criterion | Pass? | Test ID(s) | Proof (file, test and observable behaviour) |
|---|---|---|---|
| AC-1 | Yes | CHAOS-001 | `make chaos-all REPEAT=10`: **D1 10/10** (the worker SIGKILLed itself at the claim, `exited 137` every time; attempt 1 `ABANDONED` (`LEASE_EXPIRED`) and kept with no case results; attempt 2 `PASSED`; recovery median 37.4 s, max 38.4 s). **D2 10/10** (SIGKILL mid-suite after a heartbeat; attempt 1 `ABANDONED` with its heartbeat and its `TARGET_CLAIMED`, `TARGET_STARTED`, `ATTEMPT_ABANDONED` events kept, N50; attempt 2 decided the target, `TIMED_OUT` from the slow fixture; median 78.4 s, max 78.7 s). A replacement attempt in every iteration, and no active attempt left. `docs/evidence/chaos/2026-12-07/scoreboard.md`, `iterations/d01-*/` and `d02-*/`. |
| AC-2 | Yes | CHAOS-002 | **D3 10/10:** the dispatch message was re-sent 3 times byte for byte (`POST /internal/v1/chaos/republish`, 3/3 confirmed), and every time there was exactly one attempt (`1:PASSED`), one `TARGET_CLAIMED`, one `TARGET_FINISHED`, the target's status equal to its attempt's, and an empty queue afterwards. **D4 10/10:** the worker died after an accepted completion and before the ack (`exited 137`); the redelivery was acked; one attempt; the run stayed `PASSED`; one claim, one finish. The I2 check (no terminal status changed, nothing finished twice) held after all 20. API: `ChaosRepublishTest` (copies identical to the original against a real RabbitMQ, outbox row untouched). |
| AC-3 | Yes | CHAOS-003 | **D7 10/10:** two workers; the one holding the lease was frozen (`docker pause`: PID 1 is `tini`, so a SIGSTOP to it would freeze only `tini`) until the reaper abandoned attempt 1 and the other worker claimed attempt 2. After the thaw, the API logged `rejected late or invalid heartbeat: the lease was lost (attempt status ABANDONED)` with the attempt's id; the zombie logged `heartbeat answered 410 lease-expired`; attempt 1 stayed `ABANDONED`; attempt 2 decided the target. **By hand** (`docs/evidence/raw/prd-10/d7-by-hand.txt`, below): the same outcome with every command and its output. |
| AC-4 | Yes | (FR-3, FR-4) | Every drill showed the **same invariant result on every repeat** (scoreboard column "Same result every repeat": yes ×10), with I1–I9 held before and after all 100 iterations (`invariants.json` per iteration). The checks are proven able to fail: `make chaos-selftest` planted one violation per invariant in a throwaway copy of the database, and all nine flagged their own row. Failures are reported with their root cause. The first D6–D10 run (2026-12-04) failed D9 and D10, and the cause was found and recorded: the host went to sleep mid-run (OrbStack's VM log: asleep 04:18–05:30 local; API and broker logs silent for the same span), not a drill. `make chaos` now holds an idle-sleep assertion on macOS (`33362da`). |
| AC-5 | Yes | CHAOS-004 | API: `ChaosStartupTest` starts the real application with `TESTGRID_CHAOS=enabled` and no or another profile, with a `TG_FAULT` point and no gate, and with a mistyped value; each startup is refused with its message. `ChaosGateTest`, `ChaosDisabledApiTest` (hooks and reports `404`, `capabilities.chaos` false). Worker: `config.test.ts` (the same refusals). **Live:** a worker container started with `TG_FAULT_WORKER=after_claim` and no gate exited 1 with `TG_FAULT is only honoured with TESTGRID_PROFILE=local and TESTGRID_CHAOS=enabled (CHAOS-004)`. |

## Tasks completed

| Task | Commit(s) | Notes |
|---|---|---|
| T1 | `d2d01af`, `063e3c9`, `a848e10` | One chaos gate for every fault hook (N46), the startup refusals in the API and the worker; internal hooks: markers (`FAULT_INJECTED`, V19, N48) and republish (D3). |
| T2 | `2831165`, `8948f1a`, `6c04f72` | `chaos/`: the runner (Compose, psql and the hooks through the containers, condition waits, non-destructive reset, N49), drills D1–D5, `make chaos` / `chaos-all`. |
| T3 | `decc0de`, `82d8002`, `33362da` | `GET /readyz` (N53); drills D6–D10; `--drill` lists; macOS keep-awake for `make chaos`. N52, N53 proposed. |
| T4 | `e9675e7`, `d1564f3`, `e4704d3` | `chaos/src/validate.ts` (I1–I9), checked before and after every iteration; the report (scoreboard, `results.json`, per-iteration logs, timelines, invariants); `make chaos-selftest`. |
| T5 | `a1f8ed4`, `d892e5f`, `81c1bcc` | `GET /api/v1/chaos/reports[/{id}]` read-only (N47), `capabilities.chaos`, the `/chaos` pages, fault markers on the run timeline. |
| T6 | this commit | The 10× campaign, D7 by hand, the self-test and validator outputs, this file. |

## Changed files

- `api/src/main/java/dev/testgrid/api/chaos/*`: the gate, the hooks (markers, republish), the report store and controller; `dispatch/FaultInjector.java` (behind the gate), `dispatch/OutboxPublisher.java` and `OutboxRepository.java` (republish), `domain/EventType.java` (`FAULT_INJECTED`), `health/ReadinessController.java` (`/readyz`), `meta/CapabilitiesController.java` (`chaos`), `application.properties`.
- `api/src/main/resources/db/migration/V19__fault_injected_event.sql`.
- `api/src/test/…`: `ChaosGateTest`, `ChaosStartupTest`, `ChaosRepublishTest`, `ChaosMarkerApiTest`, `ChaosDisabledApiTest`, `ChaosReportApiTest` (with a real `results.json` fixture), `ReadinessTest`, `HealthControllerTest`.
- `api/openapi.yaml`, `packages/contracts/src/api.ts`: regenerated.
- `chaos/`: `src/` (stack, api, wait, facts, drill, args, validate, report, main, selftest), `drills/` (D1–D10, common, index), `test/`, `README.md`, `package.json`, `tsconfig.json`.
- `worker/src/config.ts`, `worker/test/config.test.ts`: the gate in the worker.
- `web/src/chaos/*`, `web/src/runs/detail/{Timeline.tsx,timelineModel.ts,timelineModel.test.ts}`, `web/src/runs/useRunEvents.ts`, `web/src/app/{AppShell.tsx,routes.tsx,AppShell.test.tsx}`, `web/src/api/*`, `web/src/test/api.ts`.
- `infra/compose/compose.yaml` (`TESTGRID_CHAOS`, the read-only report mount), `.env.example`, `Makefile` (`chaos`, `chaos-all`, `chaos-selftest`, keep-awake), `.prettierignore`, `scripts/crash-check.sh`, `scripts/eval-failures.ts`.
- `docs/API_AND_DATA_CONTRACTS.md` (§4, §5, §7), `docs/CONFLICT_REGISTER.md` (N46–N53), `docs/RUNBOOK.md`, `docs/SECURITY_AND_TEST_STRATEGY.md`, `docs/evidence/chaos/` (README and the 2026-12-07 campaign), `docs/evidence/raw/prd-10/`, this file.

## Actual executed commands and outputs

```text
$ make chaos-all REPEAT=10                    (2026-12-07 12:40:53 → 13:53:10 UTC; exit 0)
d01-worker-kill-claimed  10/10 passed  invariants held  max recovery 38417 ms
d02-worker-kill-running  10/10 passed  invariants held  max recovery 78720 ms
d03-duplicate-delivery  10/10 passed  invariants held  max recovery 2332 ms
d04-complete-before-ack-crash  10/10 passed  invariants held  max recovery 2512 ms
d05-broker-restart  10/10 passed  invariants held  max recovery 44750 ms
d06-api-restart  10/10 passed  invariants held  max recovery 32478 ms
d07-zombie-worker  10/10 passed  invariants held  max recovery 79193 ms
d08-artifact-store-down  10/10 passed  invariants held  max recovery 12554 ms
d09-postgres-restart  10/10 passed  invariants held  max recovery 32434 ms
d10-browser-launch-failure  10/10 passed  invariants held  max recovery 2325 ms
report: docs/evidence/chaos/2026-12-07

$ make chaos-selftest                         (docs/evidence/raw/prd-10/chaos-selftest.txt)
copy validated clean: I1–I9 hold
✓ I1 … ✓ I9: each flagged its planted violation
chaos-selftest OK: every invariant flagged its planted violation

$ validate()  after the campaign              (docs/evidence/raw/prd-10/validator-after-campaign.txt)
database: {"runs":362,"attempts":468,"events":5977}
I1 … I9 ok, 0 violating rows each

$ make check && make test                     (after T5; T6 changed no code under test)
exit=0
API: tests=644 failures=0 errors=0 skipped=0  (637 after T1, 602 before PRD-09)
chaos test: ℹ pass 15  ℹ fail 0
cli test: ℹ pass 40  ℹ fail 0
demo-shop test: ℹ pass 42  ℹ fail 0
worker test: ℹ pass 156  ℹ fail 0
web test: Tests 321 passed (321)

$ make contracts-check && bash tools/vocab_check.sh
contracts-check OK: api/openapi.yaml and packages/contracts/src/api.ts match the code
vocab_check OK

$ make crash-check                            (after T1: the PRD-04 drill behind the new gate)
after_complete_before_ack: one attempt, redelivery refused (409) and acked
after_claim: attempt 1 ABANDONED (LEASE_EXPIRED), attempt 2 PASSED 38 s after the kill
crash-check OK
```

**D7 by hand** (`docs/evidence/raw/prd-10/d7-by-hand.txt`, the PRD's spot check):

```text
attempt 1 = f4a0a63d-dbc5-48c2-9378-3e7e36c2b73c on worker-7cd466c7b811 (container 7cd466c7b811), RUNNING
$ docker pause 7cd466c7b811        14:53:29
attempts: 1:ABANDONED:LEASE_EXPIRED:worker-7cd466c7b811, 2:RUNNING:-:worker-ef3fc0810ca7   14:54:02
$ docker unpause 7cd466c7b811      14:54:02
API:    WARN rejected late or invalid heartbeat: the lease was lost (attempt status ABANDONED) | attemptId=f4a0a63d-… | workerId=worker-7cd466c7b811
zombie: error lease lost; stopping the run … heartbeat answered 410 lease-expired
zombie: warn not completing an attempt whose lease was lost
end:    run TIMED_OUT; 1 ABANDONED LEASE_EXPIRED worker-7cd466c7b811; 2 TIMED_OUT TEST_TIMEOUT worker-ef3fc0810ca7
```

## Negative / failure tests

- **Chaos outside the local profile, a fault point without the gate, a mistyped setting:** refused at startup by the API and the worker (AC-5).
- **Every invariant violated on purpose:** `make chaos-selftest` (AC-4).
- **The chaos hooks and reports with chaos off:** `404`, and `capabilities.chaos` false (`ChaosDisabledApiTest`).
- **Malformed reports, unrelated folders, path traversal:** `ChaosReportApiTest` (skipped, ignored, `404` or `400`).
- **The host sleeping mid-run (unplanned, 2026-12-04):** D9 and D10 failed; the root cause is recorded under AC-4, and `make chaos` now prevents idle sleep. The same drills, alone, in pairs and in the 10× campaign, passed.
- **A flaky existing test (unplanned, T2):** `worker/test/run-playwright.test.ts` "an abort … leaves no process behind" failed once while the machine was loaded right after the drills, then passed 3/3 alone and in the rerun. It checks a killed process is gone 300 ms after the kill; it predates PRD-10 and was left unchanged.

## Security and threat check

- Input restrictions checked: the markers and republish hooks take catalogue-shaped drill names, a `[a-z0-9_-]` fault and bounded numbers, and they check that the run and target exist; report ids are `YYYY-MM-DD(-N)` before any path is built, only `results.json` is read (≤ 20 MB), and the folder is mounted read-only.
- Secret or artifact leak scan: the runner calls the hooks with curl inside the API container, so the worker token never leaves it and no internal port is published; report logs keep only lines that mention the drill's runs; the saved reports contain no token-like strings (checked in T4); `gitleaks git` over the PRD-10 commits: no leaks.
- New attack surface and its mitigation: (1) fault injection, behind one gate that the API and the worker refuse to open outside the local profile (N46, CHAOS-004); (2) two internal hooks, behind the service token and `404` when chaos is off; (3) two read-only public endpoints, `404` when chaos is off (N47); (4) `/readyz`, which says only `UP` or `DOWN` per dependency.

## Skipped or mocked tests

- The drills are live; their per-run timelines are in the report. Web unit tests (321) and chaos unit tests (15) use fakes; the `/chaos` page and the timeline markers were also checked live in the browser (T5).
- No live dashboard e2e with chaos enabled: `make dashboard-e2e` starts the stack without chaos, so the Chaos entry is absent there by design; the page is covered by Vitest with axe.
- REPEAT was the full 10 for every drill: no reduction was needed (N51).

## Screenshots / demo / raw data links

- Campaign: `docs/evidence/chaos/2026-12-07/scoreboard.md`, `results.json`, and `iterations/<drill>/<n>/{log.txt,timeline.json,invariants.json}` for all 100 iterations.
- `docs/evidence/raw/prd-10/d7-by-hand.txt`, `chaos-selftest.txt`, `validator-after-campaign.txt`.
- **Note on the scoreboard's "Commit" line:** it reads `d3ddf2f (with uncommitted changes)`, but the campaign ran on exactly `d3ddf2f`. When it started (12:40:45 UTC), `git status --short` showed nothing apart from `.claude/`, this app's untracked local settings, and the dirty check counted untracked files. The report is kept as written; from T6 on, only changed tracked files count (`chaos/src/report.ts`).

## Known limitations and deferred improvements

- **N52 and N53 are proposed, not yet confirmed by the developer:** D8 checks that nothing is stored (not a `MISSING` row), and D9 uses the new `/readyz`.
- The validator reads the whole database each time (seconds now); with far more data it would need indexes or a time window.
- I5 is sampled at validation time, not watched continuously.
- I8 is stricter than its wording (a run past its bound fails even if the stuck-runs query lists it).
- D7 freezes a whole container with `docker pause` instead of signalling one process: the faithful equivalent of SIGSTOP here, since PID 1 is `tini`.
- Network partitions beyond Compose are out of scope (PRD).
- A Mac that sleeps with the lid closed still pauses the stack; `caffeinate -i` only prevents idle sleep.
- The PRD-09 live BrowserStack retry is still pending (PRD-09 evidence, close-out).

## Explain-back review (developer's own words)

The PRD is done only when the developer can explain each invariant and the zombie-worker case without AI. **The developer's answers are still owed**; answer without notes, then compare with the code and docs.

### Quiz (answer without notes)

1. Walk through D7: who abandons attempt 1, when, and why does the thawed worker's heartbeat get `410` instead of extending its lease?
2. Pick three of I1–I9 and say for each how it is enforced (database, transaction or check) and how the validator detects a breach.
3. Why does the runner check invariants before *and* after each drill, and why over the whole database rather than just the drill's runs?
4. In D4 the worker dies after `complete` but before the ack. Why is there never a second attempt, even though the message comes back?
5. Why does `make chaos-selftest` exist, and why does it work on a copy of the database?
6. The first D6–D10 run failed D9 and D10. How was the root cause found, and why is it not a TestGrid bug?

Then, in your own words:

1. The three most important engineering decisions in this PRD, and why.
2. What happens if the main operation fails halfway through (the runner itself dies mid-drill, or the stack stays broken after a teardown)?
3. What would you change for production?

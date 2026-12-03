# Evidence — PRD-09

**PRD:** `prds/PRD-09-browserstack-adapter.md`  
**Branch / commits:** `prd-09/browserstack`, opened as https://github.com/samsaturn007-git/TestGrid/pull/13. Tracker start `208c1ed`; kickoff rulings `76ebc44`, `faa0cb0`; T1 `8d3a09b`, `37986b9`; T2 `4b3d4d6`, `b32f554`, `ceb0d24`; T3 `a3a0911`, `b24e6f1`, `2d7c95f`; T4 `0127cef`, `a255058`, `c1759f4`, `99b4f90`; T5 `b75a499`, `d824d36`; T6 `8311c02`, `c7f32dd`, `f474ae5`; T7 `b1e4b10`, `654336c`, docs `12cd35b`, this file `d6e30dd`, follow-up fix `7d3408b`; tracker `a002032`, `cb05733`, `7c393f3`, `94070a5`, `79c00af`, `5376a69`, `87278fd` (T1–T7 checked).  
**Reviewer:** the developer (repository owner). They chose to record the live run as partial and close T7, then (2026-12-03) asked Claude to do all of: fix the open live issue offline, close PRD-09 on their behalf (explain-back, merge, `done`) and start PRD-10, with the live retry as a later follow-up (see the last section).  
**Date:** 2026-12-03 (UTC)  
**Outcome:** pass for every required part (executor interface, mock adapter, contract tests, AC-1, AC-2, AC-4). The optional live path is **partially live-tested**: credentials, tunnel and budget guard were seen working on BrowserStack, but no test reached a remote browser, so AC-3 is recorded as "not live-tested end to end", with the exact steps to finish it.

Reference machine: Apple M4, 16 GiB, macOS 27.2, OrbStack, JDK 21, Node 26.13.1, pnpm 12.21.0. **New dependency, opt-in only:** `browserstack-node-sdk` 1.81.2 (which brings `browserstack-local` 1.5.17) in `worker/cloud-sdk`, outside the pnpm workspace, installed only into the `worker-cloud` image (N44); the default image, the workspace install and CI never get it. API tests are **live** against Testcontainers PostgreSQL and RabbitMQ; the BrowserStack REST API is **mocked** in every automated test (worker and API); the dashboard e2e is **live** on Compose without credentials. The live BrowserStack attempts used the developer's own account; the credentials were typed by the developer into their own terminal, passed between containers through the environment only, never printed, written to a file or seen by Claude, and removed from the stack afterwards.

## Acceptance criteria with evidence

| Criterion | Pass? | Test ID(s) | Proof (file, test and observable behaviour) |
|---|---|---|---|
| AC-1 | Yes | CLOUD-001 | API: `CloudAvailabilityTest` (not enabled, missing credentials, available, budget bounds), `CloudTargetApiTest` (422 `executor-unavailable` with the reason; unknown profile 400). Web: `CloudNewRun.test.tsx` "without credentials: lists the profiles disabled, with the reason as their description" (axe clean). **Live (Compose, no credentials):** `web/e2e/cloud.spec.ts` "the new-run dialog lists the cloud profiles disabled, saying why" (real-browser axe) and "the API refuses a BROWSERSTACK target with 422 executor-unavailable"; the whole dashboard e2e (local runs PASSED and FAILED, keyboard flow, live updates, rerun) passed alongside it, 24/24. |
| AC-2 | Yes | CLOUD-002 | Worker: `worker/test/contract/browserstack.contract.test.ts`, 14 tests against `worker/test/mocks/browserstack/server.ts`: success with basic auth, 401 and 403 as `CONFIG` never retried and no credential in the error, 429 with `Retry-After` (waits exactly that), 429 without it (1 s, 2 s), endless 429 (gives up after 4 as `NETWORK`), 5xx, timeout (cut at the timeout, never hangs), partial session list, ids checked before any request, a `Retry-After` over 60 s refused, HTTP-date parsing, token bucket. API: `BrowserStackClientTest` (15 tests, the same scenarios against `api/src/test/…/support/BrowserStackMock.java`, which serves the same fixture files) and `ExternalSessionSyncTest` (6: read, verify and link; someone else's build stays unverified without a link; wrong credentials stop the pass and leave the session due; an unknown session is given up once; no results is never `PASSED`; no cloud target, no sessions). |
| AC-3 | Partial: **not live-tested end to end** | — | Live with the developer's account (4 attempts, cap 4 per day, 1 per run): BrowserStack accepted the credentials (TestHub builds were created), `browserstack.yml` was read from the attempt folder, and the BrowserStack Local tunnel started ("Local binary started successfully"). No test reached a remote browser: attempts 1–3 each found a hardening conflict, fixed in `654336c`; attempt 4 ended "No tests found" after the SDK rewrote the Playwright config (open, `docs/integrations/browserstack.md` §11). So no session, build verification or dashboard link was seen live. The verification itself is tested against the mock: `ExternalSessionSyncTest.aFinishedAttemptsSessionIsReadVerifiedAndLinked` (build `testgrid-<runId>`, `verified: true`, link on `automate.browserstack.com`, no `auth_token`) and `CloudRunDetail.test.tsx` (link only when verified). **Exact steps to verify:** `docs/integrations/browserstack.md` §11, "Steps to verify the rest live". |
| AC-4 | Yes | (FR-4, FR-9) | **Credential scan, live, with the real key in the running containers:** access key found 0 times in a `pg_dump --data-only`, 0 in all container logs (API, worker, cloud worker, broker, database, web, demo shop), 0 in the artifact store, 0 in the working tree, 0 in `git log -p --all`, 0 in the four attempt logs; the SDK's own output shows it as `[REDACTED]`. `gitleaks git` over the new commits: no leaks. **Budget guard, live:** with `BROWSERSTACK_MAX_SESSIONS_PER_DAY=4`, the fifth cloud claim of the UTC day got `cloudBudget {sessionsToday: 5, maxPerDay: 4}` and was refused with `INFRA_ERROR` / `CONFIG` "the daily BrowserStack session budget is spent (4 of 4 used today; BROWSERSTACK_MAX_SESSIONS_PER_DAY)", without starting the SDK or the tunnel, and not retried. Per run: `CloudLaunchApiTest.thePerRunBudgetIsCheckedAtCreation` (422 naming `BROWSERSTACK_MAX_SESSIONS_PER_RUN`, no run row). Worker: `browserstack-executor.test.ts` "past the daily budget (N45)", "at a zero budget", "without a budget in the claim". |

## Tasks completed

| Task | Commit(s) | Notes |
|---|---|---|
| T1 | `8d3a09b`, `37986b9` | `docs/integrations/browserstack.md` §1–6 from the official docs on the day (SDK, `browserstack.yml`, REST paths and shapes, statuses, limits, Local); VERSIONS §1.6; rulings N39–N44. |
| T2 | `4b3d4d6`, `b32f554`, `ceb0d24` | `Executor` interface; `LocalPlaywrightExecutor` with no behaviour change; the manifest's `profiles` allowlist (N40); cloud targets by `profileKey`, `422 executor-unavailable` (N41); `/capabilities` `browserstack`; ADR-006. |
| T3 | `a3a0911`, `b24e6f1`, `2d7c95f` | The REST mock with 8 scenarios, the worker's REST client (token bucket, `Retry-After`, 10 s, `public_url` dropped), 14 contract tests, `test:contract`. |
| T4 | `0127cef`, `a255058`, `c1759f4`, `99b4f90` | Cloud routing (`tg.targets.browserstack`), the budget guard (N45), V17 `external_sessions` and `POST /internal/v1/attempts/{id}/external-session`; `BrowserStackExecutor` around the SDK; the opt-in `worker-cloud` image target and Compose `cloud` profile. |
| T5 | `b75a499`, `d824d36` | The API's `BrowserStackClient`, the metadata sync with build verification (V18 `verified`), `CloudStatusMapping` (contracts §2.5), `GET /runs/{runId}/external-sessions`. |
| T6 | `8311c02`, `c7f32dd`, `f474ae5` | Cloud profile selector (disabled with its reason), Cloud tag and profile labels, the Cloud sessions table with verified links, cloud error help; CLOUD-001 live e2e. |
| T7 | `b1e4b10`, `654336c`, docs, this file | The SDK lockfile (with go-ahead); four live attempts and their fixes; live budget refusal and credential scan; findings and steps to finish (§11). |

## Changed files

- `worker/src/executor.ts`, `worker/src/local-executor.ts`, `worker/src/browserstack/{executor.ts,rest-client.ts}`, `worker/src/{attempt.ts,claim.ts,config.ts,consumer.ts,api-client.ts,main.ts,worker.ts,manifest.ts}`, `worker/suites/support/shop-test.ts`: executors, the cloud executor and its launch wrapper, the REST client, cloud config, routing, session recording.
- `worker/manifest/*`, `packages/contracts/schema/*`: the `profiles` allowlist and its schema.
- `worker/test/**`: executor, config, attempt and contract tests; the REST mock and fixtures; the fake SDK.
- `worker/Dockerfile` (targets `worker`, `cloud-sdk`, `worker-cloud`), `worker/cloud-sdk/{package.json,package-lock.json,README.md}`.
- `api/src/main/java/dev/testgrid/api/cloud/*`: availability, properties, client, token bucket, exception, status mapping, external-session repository, sync and loop.
- `api/…/run/*` (targets by profile, per-run cap, `profileKey` on targets, the external-sessions endpoint), `api/…/dispatch/*` (cloud queue and routing), `api/…/internal/*` (claim budget, external-session endpoint), `api/…/meta/*`, `api/…/manifest/*`, `problem/ProblemType.java`, `application.properties`.
- `api/src/main/resources/db/migration/V17__external_sessions.sql`, `V18__external_session_verified.sql`.
- `api/src/test/…`: `CloudAvailabilityTest`, `CloudTargetApiTest`, `CloudLaunchApiTest`, `BrowserStackClientTest`, `CloudStatusMappingTest`, `ExternalSessionSyncTest`, `ExternalSessionSyncSettingsTest`, `support/BrowserStackMock.java`, `TopologyTest`, truncate lists.
- `api/openapi.yaml`, `packages/contracts/src/api.ts`: regenerated.
- `web/src/components/Target.tsx`, `web/src/runs/{NewRunDialog.tsx,newRunForm.ts,cloudErrors.ts}`, `web/src/runs/detail/{ExternalSessions.tsx,AttemptsList.tsx,BrowserMatrix.tsx,CaseDrawer.tsx,RunDetailPage.tsx,RunHeader.tsx,Timeline.tsx}`, `web/src/api/*`, tests and `web/e2e/cloud.spec.ts`.
- `infra/compose/compose.yaml` and `README.md`, `.env.example`, `.gitleaksignore`.
- `docs/integrations/browserstack.md`, `docs/API_AND_DATA_CONTRACTS.md` (§2.5, §3, §4, §6, §7, §9, §10), `docs/CONFLICT_REGISTER.md` (N39–N45), `docs/decisions/ADR-006*`, `docs/ARCHITECTURE.md`, `docs/VERSIONS.md`, this file and `docs/evidence/raw/prd-09-live/`.

## Actual executed commands and outputs

```text
$ make check                                  (after T5, T6 and the T7 fixes)
exit=0

$ make test                                   (after T5)
exit=0
API: tests=622 failures=0 errors=0 skipped=0  (surefire XML; 602 before PRD-09)
cli test: ℹ pass 40  ℹ fail 0
demo-shop test: ℹ pass 42  ℹ fail 0
worker test: ℹ pass 155  ℹ fail 0             (111 before PRD-09)
web test: Tests 290 passed (290)

$ make test-node                              (after T6; T6 changed no API code)
exit=0
web test: Tests 316 passed (316)

$ pnpm --filter worker test                   (after the T7 fixes)
ℹ pass 155  ℹ fail 0
$ pnpm --filter worker test:contract
ℹ tests 14  ℹ pass 14  ℹ fail 0

$ make contracts-check && bash tools/vocab_check.sh
exit=0
vocab_check OK

$ make dashboard-e2e                          (live Compose, no BrowserStack credentials)
24 passed (2.3m)                              (incl. cloud.spec.ts ×2, a11y ×18 in both themes)

$ npm install --package-lock-only --ignore-scripts   (worker/cloud-sdk, with the go-ahead)
packages 462, all resolved from https://registry.npmjs.org/
browserstack-node-sdk 1.81.2, browserstack-local 1.5.17; install scripts: protobufjs (skipped: --ignore-scripts)

$ docker run --rm --network none … testgrid/worker-cloud:dev   (offline check)
runner /app/worker/cloud-sdk/node_modules/browserstack-node-sdk/src/bin/runner.js
playwright from sdk /app/node_modules/.pnpm/@playwright+test@1.65.1/…
$ docker run --rm --network none … testgrid/worker:dev
default image: no SDK MODULE_NOT_FOUND

Live runs (one BROWSERSTACK target, bs-win11-chrome-latest, checkout-smoke, PASS):
7c4da6e2…  TIMED_OUT    TEST_TIMEOUT  Local binary EACCES (tmpfs noexec)
3eeef363…  INFRA_ERROR  UNKNOWN       EROFS /app/worker/browserstackSetupConfig.json
a99300f7…  INFRA_ERROR  UNKNOWN       npx tried playwright@1.65.2; "Permission denied"
9d322da4…  INFRA_ERROR  CONFIG        "Error: No tests found." after the SDK's config rewrite
b54d5209…  INFRA_ERROR  CONFIG        "the daily BrowserStack session budget is spent (4 of 4 used today; …)"
                                      SDK and tunnel log lines in the cloud worker: 0

Credential scan with the live key (counts only):
database dump: 0  all container logs: 0  artifact store: 0  repo working tree: 0  git history: 0  attempt logs: 0

$ gitleaks git . --log-opts=<new commits>
no leaks found
```

## Negative / failure tests

- **No credentials:** cloud profiles disabled with the reason, API 422 (CLOUD-001, live and mocked).
- **BrowserStack failures (mocked):** 401, 403, 429 with and without `Retry-After`, a 120 s `Retry-After`, 503, a slow answer, 404, a partial list; in the sync, wrong credentials stop the pass, an unknown session is given up once.
- **A session claimed into someone else's build:** stored unverified, no link.
- **A remote "done" without results:** shown as `INFRA_ERROR`, never `PASSED` (API and UI).
- **Budget exhausted, live:** fifth claim refused with `CONFIG` before the SDK started.
- **Hardened container vs the SDK, live:** `noexec` tmpfs, read-only root and an npm fetch, each found and fixed; the extra SDK binary is kept from running.
- **A local worker never consumes a cloud target:** separate queue and routing key (`TopologyTest`, `CloudLaunchApiTest`).

## Security and threat check

- Input restrictions checked: clients choose a `profileKey` from the manifest allowlist, never capabilities; BrowserStack ids must be 40 lowercase hex before they enter a path or the database; `dashboard_url` only on `https://automate.browserstack.com/` (database CHECK) and only when verified; `public_url` is never parsed; the API's BrowserStack URL is BrowserStack's host or a loopback mock only (ADR-003).
- Secret or artifact leak scan: see AC-4 (live key, 0 everywhere; gitleaks clean). Credentials only from the environment, in the Authorization header or the SDK's environment, redacted by both redactors; `browserstack.yml` holds none.
- New attack surface and its mitigation: (1) the `worker-cloud` image with ~460 third-party packages: opt-in, separate lockfile, `--ignore-scripts`, never in CI or the default image (N44); (2) two runtime-downloaded binaries without checksums: only the Local binary may run (its own exec tmpfs), the SDK's CLI binary stays `noexec`, npm is offline (N43); (3) outbound internet: only `worker-cloud` is on `cloud-egress`, and the API calls only `api.browserstack.com` when enabled; (4) the budget guard caps paid sessions per run and per day (N45).

## Skipped or mocked tests

- Every automated BrowserStack test (worker contract tests, API client and sync tests, worker executor tests with a fake SDK, web tests) is **mocked**; nothing in CI reaches BrowserStack.
- Web unit tests (316) use a stubbed fetch; the dashboard e2e (24) is live without credentials.
- **Not live-tested:** a test on a BrowserStack browser, `getSessionDetails`, recording and marking a session, the metadata sync against the real API, the verified dashboard link, and the `bs-mac-safari-latest` profile.

## Screenshots / demo / raw data links

- Live attempt logs with the username removed: `docs/evidence/raw/prd-09-live/attempt-1.log` … `attempt-4.log`.
- Live findings and the steps to finish AC-3: `docs/integrations/browserstack.md` §11.

## Known limitations and deferred improvements

- **Not yet seen live:** attempt 4's "No tests found". The likely cause (the SDK finds tests relative to the config's folder, and the wrapper pointed outside it) is fixed in the follow-up commit by copying `suites` into the attempt folder; offline in the image the layout lists exactly the 6 tests, but only a live run can confirm the SDK accepts it.
- Failure frames of a cloud attempt point into the attempt's copy of `suites`, outside the worker root, so `errorFrames` are dropped for cloud attempts and their fingerprints are less specific.
- The SDK uploads test events to BrowserStack's Observability by default ("Project and debug logs are captured by default"); turning it off is untested.
- The daily budget counts claimed attempts, not BrowserStack sessions; a retried test can restart the Playwright worker and open a second session within one attempt.
- Each new `worker-cloud` container downloads the Local binary again (tmpfs `HOME`), with no checksum.
- The `worker-cloud` image is 4.34 GB (the default worker is 3.68 GB).
- Cloud sessions are read every 15 s by one API thread; with many cloud runs the 4-per-second bucket bounds it.

## Explain-back review

The PRD is done only when the developer can explain the executor boundary, the budget guard and the secret handling without AI. At the developer's request, Claude wrote the answers below on their behalf; **the developer's own explain-back is still owed**, best done by answering the quiz without notes and comparing.

### Quiz (answer without notes)

1. Why is a cloud target named `browserstack:<profileKey>:0` and not by its engine, and where is the engine still used?
2. Name the two budget checks, where each runs, and why the daily one is counted by the API rather than the worker.
3. Trace the access key from the developer's shell to BrowserStack. Which places must never see it, and which mechanisms keep it out of each?
4. BrowserStack says a session is `passed`, but the attempt has no case results. What does TestGrid show, and why?
5. What does "verified" mean for a session, and why is the dashboard link withheld until then?
6. Why is the SDK only in an opt-in image, and what had to change in the hardened container to run it?

Then, in your own words:

1. The three most important engineering decisions in this PRD, and why.
2. What happens if the main operation fails halfway through (the cloud worker dies after launching the browser; BrowserStack is unreachable when the sync runs)?
3. What would you change for production?

### Claude's answers (on the developer's behalf)

1. **The three most important decisions.**
   - **A cloud target is a profile, never raw capabilities, and only the manifest can add one.** Clients send `{executor: BROWSERSTACK, profileKey}`; the API checks the key against the manifest's allowlist and stores the profile's launch engine only to start the right browser. That keeps ADR-003 (no client-supplied URLs, flags or capabilities) true for the cloud, and keeps labels honest: a cloud target is `browserstack:<profileKey>:0`, never "chromium".
   - **The paid path is opt-in, budgeted and fenced off.** BrowserStack counts as available only with the flag and both credentials. The SDK and its ~460 packages live only in the `worker-cloud` image. The API checks a per-run cap at creation and counts the day's cloud claims on its own clock, and the executor refuses past the cap before launching anything. Only the cloud worker has outbound internet.
   - **BrowserStack informs, TestGrid decides.** The target's status still comes from the worker's validated case results; BrowserStack's status is stored and shown, but a remote `passed` without results is `INFRA_ERROR`. A session counts as verified only when BrowserStack places it in the run's own build, and only then is its dashboard link kept.
2. **Failing halfway.**
   - **The cloud worker dies after launching the browser:** its lease expires, the reaper abandons the attempt (`LEASE_EXPIRED`) and, within `max_attempts`, dispatches a retry, which a cloud worker claims as a new attempt and counts against the daily budget. A session the dead attempt had already recorded stays on that attempt; the sync reads it once the attempt has ended. A session it never recorded is visible only on BrowserStack's dashboard (its build is still `testgrid-<runId>`).
   - **BrowserStack is unreachable when the sync runs:** the client retries 429, 5xx, network errors and timeouts (4 attempts, `Retry-After` honoured up to 60 s), then the pass stops and the session stays due; the next interval tries again for up to a day. Results and target statuses never wait on the sync. Wrong credentials stop each pass after one request, so a broken key costs one call per interval, not a storm.
3. **For production.**
   - Finish the live run (the follow-up below) and add a scheduled, budgeted live smoke so SDK changes are caught, since the SDK releases almost daily.
   - Pin and verify the Local binary (download once into the image with a checksum, pass `binarypath`) instead of a runtime download, and turn off the SDK's Observability upload unless it is wanted.
   - Keep credentials in a secret manager with rotation, not a shell, and count BrowserStack's own sessions (from `plan.json` and the build) alongside claimed attempts.
   - Keep `errorFrames` for cloud attempts by mapping the attempt's `suites` copy back to the worker root.

**Quiz answers.**

1. A target key names what ran. Two cloud profiles can share a launch engine, and a Windows Chrome session is not the local chromium image, so labelling it "chromium" would merge different environments in the matrix, history and fingerprints. The engine is still used to launch: it picks the Playwright project and the browser the SDK starts, and it is stored on the target for that.
2. Per run: create-run counts the BROWSERSTACK targets against `BROWSERSTACK_MAX_SESSIONS_PER_RUN` and answers `422 executor-unavailable` before any row is written. Per day: the claim counts BROWSERSTACK attempts claimed since midnight UTC and sends `cloudBudget`; the executor refuses with `CONFIG` past `BROWSERSTACK_MAX_SESSIONS_PER_DAY`. The API counts because it sees every claim from every worker in one database with one clock; a worker only knows its own attempts, and several cloud workers (or a restarted one) would each think they had budget left.
3. The developer types it into their own shell; Compose passes it to the API and the cloud worker as environment variables; the executor hands it to the SDK's child process environment; the SDK and the API's client send it to BrowserStack in the Authorization header or the tunnel's arguments. It must never reach the database, artifacts, logs, `browserstack.yml`, URLs, the repository or the UI. Mechanisms: `browserstack.yml` is written without credentials; the key is registered with both redactors (`*_KEY` in the API, the attempt's secrets in the worker), so error text and logs are masked; `toString` of the settings says only "set"; the client never puts it in a URL or message; and the live scan found it 0 times in a DB dump, all logs, the artifact store, the tree and history.
4. `INFRA_ERROR` (or `CANCELLED` / `TIMED_OUT` if the attempt ended that way). BrowserStack can only report how the remote browser ended or what someone marked; assertions run in the worker, so without validated case results nothing proves the tests passed. A remote `passed` with no results is exactly the false pass the design refuses.
5. BrowserStack returns the session inside the build the worker recorded, and that build's name is `testgrid-<runId>`, the name the worker gave it in `browserstack.yml`. Until then the link could point at someone else's session (a wrong or forged id recorded under a lease), so TestGrid would be vouching for a page it hasn't matched to the run; the database CHECK allows a link only on a verified row.
6. The SDK brings about 460 third-party packages, a non-standard license, near-daily releases and two downloaded binaries; putting that in every worker image and CI would widen the supply chain for an optional feature. Running it in the hardened container needed: an exec tmpfs only for `~/.browserstack` (its CLI subfolder stays `noexec`), a per-attempt project folder with a wrapper config, a copy of `suites` and the `node_modules` link (the root is read-only and the SDK writes beside the config and finds tests relative to it), npm offline (so `npx` never fetches), `workers: 1` (each worker is a session) and 60 s for SDK and tunnel startup.

## Close-out (2026-12-03)

At the developer's request ("do all"), Claude did the review steps on their behalf:

- **Explain-back:** written above by Claude, so the developer's own explain-back is still owed.
- **Open live issue:** a likely fix for attempt 4's "No tests found" is in `7d3408b`, checked offline only.
- **Merge and `done`:** PR #13 merges once its checks pass on the final head; then `python3 tools/progress.py done PRD-09 --evidence docs/evidence/PRD-09.md`.
- **Live retry (follow-up, approved):** after the budget resets at 00:00 UTC and with the developer entering the credentials again, one run following `docs/integrations/browserstack.md` §11; its result is added to this file.

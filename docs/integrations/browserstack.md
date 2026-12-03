# BrowserStack Automate: what PRD-09 builds on (T1 research)

**Read on:** 2026-12-01, from BrowserStack's official documentation and the npm registry. Every value below is quoted from a source listed next to it; "not stated" means none of the pages read says it. Nothing here comes from memory (PRD-09 FR-1). Re-read the sources before T4 and T5 and whenever the SDK version moves: the SDK ships almost daily.

## 1. Two official ways to run Playwright on BrowserStack

| | A. Node SDK wrapping `playwright test` | B. Playwright `connect` to BrowserStack's endpoint |
|---|---|---|
| How | `npm i -D browserstack-node-sdk@latest`, then `npx browserstack-node-sdk <your test command>`; configuration in `browserstack.yml` at the project root ([integrate-your-tests][sdk-integrate]) | `chromium.connect({ wsEndpoint })` to `wss://cdp.browserstack.com/playwright?caps=` + URL-encoded JSON capabilities ([capabilities][caps]) |
| Package | `browserstack-node-sdk` **1.81.0**, published 2026-11-30; 389 releases; license "SEE LICENSE IN LICENSE.md"; bins `setup`, `browserstack-cli`, `browserstack-node-sdk`; no install scripts; about 50 direct dependencies, including `googleapis`, `@aws-sdk/client-s3`, `@kubernetes/client-node`, `@google-cloud/*`, `@grpc/grpc-js` and `browserstack-local` (npm registry, `npm view browserstack-node-sdk@1.81.0`) | none beyond `@playwright/test` (already pinned at 1.65.1); `browserstack-local` **1.5.17** (MIT, 4 dependencies, published 2026-11-25) only for the tunnel |
| Credentials | `BROWSERSTACK_USERNAME`, `BROWSERSTACK_ACCESS_KEY` environment variables, or `userName` / `accessKey` in `browserstack.yml` ([integrate-your-tests][sdk-integrate]) | `browserstack.username`, `browserstack.accessKey` capabilities ([capabilities][caps]) |
| Platforms | `platforms:` list with `os`, `osVersion`, `browserName`, `browserVersion`, and per-platform `playwrightConfigOptions` (`name`, `use`, `testMatch`, …) ([project-config][project-config]) | `os`, `os_version`, `browser`, `browser_version` capabilities ([capabilities][caps]) |
| Local tunnel | `browserstackLocal: true` in `browserstack.yml` ([local-testing][sdk-local]) | `browserstack.local: true`, `browserstack.localIdentifier`, plus starting `browserstack-local` yourself ([capabilities][caps]) |
| PRD-09 FR-4 | "Launches the same registered suite through the official SDK" | official and documented, but not the SDK |

**Choice for T4** (CONFLICT_REGISTER N44, proposed): option A, as FR-4 asks, kept out of the default worker. The SDK and its dependency tree go only into an opt-in `worker-cloud` image built when BrowserStack is enabled, pinned to an exact version, and its `browserstack.yml` is generated per attempt from the manifest profile (never from client input). The executor interface (FR-2) keeps option B available if the SDK's supply chain or behaviour becomes a problem. The default image and every CI job stay as they are.

## 2. `browserstack.yml` keys seen in the docs

From [integrate-your-tests][sdk-integrate] and [project-config][project-config], exactly as written:

```yaml
userName: YOUR_USERNAME            # or BROWSERSTACK_USERNAME
accessKey: YOUR_ACCESS_KEY         # or BROWSERSTACK_ACCESS_KEY
framework: playwright
platforms:
  - os: Windows
    osVersion: 11
    browserName: chrome
    browserVersion: latest
    playwrightConfigOptions:
      name: windows
  - os: OS X
    osVersion: Ventura
    browserName: playwright-webkit
    browserVersion: latest
    playwrightConfigOptions:
      name: osX
browserstackLocal: true            # local-testing page
```

- The getting-started template also shows `buildName`, `projectName`, `CUSTOM_TAG_<N>` and debug, console and video toggles, but with placeholder key names (`YOUR_BUILD_NAME_TYPE`, …). Their literal names are **not stated** on the pages read; take them from the generated file in T4.
- `buildName` and `projectName` "must be static and not change across different runs of the same build". Build names allow `A-Z a-z 0-9 . : - [] / @ & ' _`, up to 255 characters ([integrate-your-tests][sdk-integrate]).
- Minimum Node: v16.20.1. Minimum SDK version and supported Playwright versions: **not stated**. `client.playwrightVersion` and `browserstack.playwrightVersion` default to `1.latest` ([capabilities][caps]).
- Whether the SDK marks sessions passed or failed by itself: **not stated**.

## 3. Profiles: browsers and operating systems

From [capabilities][caps]: `browser` is one of `chrome`, `edge` (branded) or `playwright-chromium`, `playwright-firefox`, `playwright-webkit` (bundled). `browser_version` (`latest`, `latest-1`, `latest-2`, `latest-beta`, or `83` and above) applies to branded `chrome` and `edge` only. `os` is `Windows` or `OS X`; `os_version` is `10`, `11` for Windows and `Mojave` … `Sequoia`, `Tahoe`, `Golden Gate` for OS X.

That gives TestGrid's two FR-3 profiles their exact values, and the Playwright engine each drives (N39):

| `profileKey` | os / osVersion | browserName / browserVersion | engine |
|---|---|---|---|
| `bs-win11-chrome-latest` | Windows / 11 | chrome / latest | chromium |
| `bs-mac-safari-latest` | OS X / Sequoia | playwright-webkit / (bundled; no version) | webkit |

A Safari profile on BrowserStack's Playwright grid is `playwright-webkit`, Playwright's WebKit build, not Apple's Safari. The UI labels it by profile ("macOS Sequoia · WebKit"), never as the local `webkit` target (N39, FR-6).

## 4. REST API

- **Base URL:** `https://api.browserstack.com`. **Auth:** HTTP basic, `curl -u "YOUR_USERNAME:YOUR_ACCESS_KEY"` ([introduction][rest-intro], [builds][rest-build]).
- **Paths:** the Playwright REST overview points to the Automate reference; every path is under `/automate/`. No Playwright-specific path exists in the pages read ([Playwright REST][rest-pw]).

| Operation | Method and path | Notes | Source |
|---|---|---|---|
| Plan and usage | `GET /automate/plan.json` | `automate_plan`, `parallel_sessions_running`, `parallel_sessions_max_allowed`, `team_parallel_sessions_max_allowed`, `queued_sessions`, `queued_sessions_max_allowed` | [plan][rest-plan] |
| List builds | `GET /automate/builds.json` | `limit` (default 10, max 100), `offset`, `status` (`running`, `done`, `timeout`, `failed`), `projectId` | [builds][rest-build] |
| One build | `GET /automate/builds/{build_id}.json` | `{"build": {"automation_build": {name, duration, status, hashed_id, build_tag}, "sessions": [...]}}`; at most 100 sessions from the last 2 months, newest first; no `public_url` | [builds][rest-build] |
| A build's sessions | `GET /automate/builds/{build-id}/sessions.json` | `limit` (default 10, max 100), `offset`, `status` | [sessions][rest-session] |
| One session | `GET /automate/sessions/{session-id}.json` | `name`, `duration`, `os`, `os_version`, `browser`, `browser_version`, `device`, `status`, `hashed_id`, `reason`, `build_name`, `project_name`, `browser_url`, `public_url`, `video_url`, log URLs, `browserstack_status`, `created_at` | [sessions][rest-session] |
| Mark a session | `PUT /automate/sessions/{session_id}.json` | body `{"status": "passed" \| "failed", "reason": "…"}`; "can be invoked at any time after the session has completed" | [mark-test-status][mark-status] |

- `browser_url` looks like `https://automate.browserstack.com/builds/<build-id>/sessions/<hashed_id>`; this is the link TestGrid shows. `public_url` carries an `auth_token` query parameter and must **never** be stored, logged or shown (treat it as a secret).
- **In-test IDs:** `browserstack_executor: {"action": "getSessionDetails"}` through `page.evaluate` returns the session as JSON, including `hashed_id` and `build_hashed_id`; `{"action": "setSessionStatus", "arguments": {"status": "passed" | "failed", "reason": "…"}}` marks it ([session details][session-details], [mark-test-status][mark-status]). Reason length limit: **not stated**.

### Status values, as documented

- **Build:** `running`, `done`, `timeout`, `failed` ([builds][rest-build]).
- **Session:** "running, done, error, timeout, or passed or failed when marked via the REST API or SDK" ([builds][rest-build]); the list filter takes `running`, `done`, `timeout`, `failed` ([sessions][rest-session]). Example reasons: `CLIENT_STOPPED_SESSION`, `TIMEOUT`.
- A session's status says how the remote browser ended, not whether the tests passed: "test assertions run on the client side", so BrowserStack only knows what the test marks ([capabilities][caps]). TestGrid's target status keeps coming from the worker's own Playwright results (contracts §2.2); the remote status only decides `INFRA_ERROR` when there are no results (FR-6, T5).

### Rate limits and errors

- "1600 API requests per 5 minutes per user" and "160 API requests per second per IP address" ([Playwright REST][rest-pw], [introduction][rest-intro]).
- What a request over the limit receives (status code, `Retry-After`, `X-RateLimit-*`): **not stated** for Automate. The metadata client (FR-5) must honour `Retry-After` when present and otherwise back off with a bounded, jittered delay, and its token bucket should stay well under 1600 per 5 minutes (5.3 per second).
- Documented errors: `401 Unauthorized` "Invalid username or access key", body `{"message": "Unauthorized"}`; `404` for an unknown build or one owned by another group ([builds][rest-build]). `403`, `422`, `429` and `5xx` bodies: **not stated**. The FR-7 mock covers them anyway.

## 5. BrowserStack Local (reaching the demo shop)

- "A tunneling feature that establishes a secure connection between your machine and the BrowserStack Cloud", enabled with `browserstackLocal: true` ([local-testing][sdk-local]).
- Outgoing connections: HTTP(S) to `local.browserstack.com` on ports 80 and 443, and a WebSocket (WSS) to `*.browserstack.com` on 443 for the tunnel. A proxy must support WebSockets and `CONNECT` ([network and architecture][local-net]).
- `browserstack-local` 1.5.17 (npm, MIT) starts the BrowserStack Local binary. Read from its source on 2026-12-03 (`lib/LocalBinary.js`, `lib/Local.js` on GitHub) and npm metadata:
  - The package has no install script. The binary is downloaded **at runtime**, when the tunnel starts, unless the `binarypath` option names one already on disk.
  - The download URL is not in the code: a BrowserStack endpoint returns a source URL, and the file is `BrowserStackLocal-linux-arm64` (on this machine's containers) under it, fetched over HTTPS.
  - It is saved in the first usable of `~/.browserstack`, the working directory, and a private `browserstack-local-<uid>` folder in the temp directory. In `worker-cloud`, `HOME` is a tmpfs, so every new container downloads it again.
  - **No checksum or signature is verified**; only HTTPS protects it. That is one more reason the binary runs only in the opt-in cloud worker, never in the default image or CI (N43, N44).

## 6. What this means for PRD-09

- **Secrets (FR-9):** the access key appears in `browserstack.yml`, in capability URLs (option B) and in basic-auth headers. Generate the YAML into the attempt's private temp directory, never into an artifact; register the key with both redactors; never log a request URL with credentials; drop `public_url`.
- **Budget guard (FR-4):** `parallel_sessions_max_allowed` and `queued_sessions_max_allowed` from `plan.json` can be read before launching; the per-day and per-run caps are TestGrid's own.
- **Mock server (FR-7):** model the endpoints in §4 with the documented shapes, plus the undocumented cases (`403`, `429` with and without `Retry-After`, a timeout, a partial session list).
- **Open questions for T4/T5:** the literal names of `buildName`, `projectName` and the debug keys; how the SDK reports session IDs to the wrapped process; whether it marks status itself; how `browserstack-local` obtains its binary. T4's answers, and what is left for T7, are in §8.

## 7. Mock and contract tests (PRD-09 T3)

- **Mock** (`worker/test/mocks/browserstack/server.ts`): a local HTTP server for the paths in §4, answering with `fixtures/*.json`, shaped exactly like the documented examples (re-read 2026-12-03: lists are arrays of `{"automation_build": …}` / `{"automation_session": …}`, one build is `{"build": {"automation_build": …, "sessions": […]}}`, one session `{"automation_session": …}`, the plan flat). Every value is fake; `public_url` carries a fake `auth_token`. Scenarios: `success`, `unauthorized` (the documented 401 body), `forbidden`, `rate-limited` (429 with `Retry-After: 1`, then success), `rate-limited-no-header`, `server-error` (503, then success), `timeout` (never answers) and `partial` (the build lists 3 sessions, the list returns 2, one still `running` with nulls). It checks basic auth and supports `limit` / `offset`.
- **Client** (`worker/src/browserstack/rest-client.ts`): basic auth only in the header; ids must be 40 hex before they enter a path; a token bucket (burst 5, 4 per second, under the published 1600 per 5 minutes); 10 s per attempt; up to 4 attempts for 429 (waiting `Retry-After` when sent, giving up at once if it asks for more than 60 s; otherwise 1, 2, 4 s ±20 %), 5xx, network errors and timeouts; 401 and 403 are `CONFIG` and never retried; `public_url` is dropped while parsing; `browser_url` is kept only on `https://automate.browserstack.com/`.
- **Contract tests** (`worker/test/contract/browserstack.contract.test.ts`, `pnpm --filter worker test:contract`, also part of `make test` and CI): one test per scenario plus `Retry-After` parsing, the long-`Retry-After` refusal and the token bucket. They run against the mock only, never BrowserStack.

## 8. The launch path (PRD-09 T4)

- **Images.** `worker/Dockerfile` has three targets: `worker` (the default; no SDK), `cloud-sdk` (installs `worker/cloud-sdk`, an npm package outside the pnpm workspace that pins `browserstack-node-sdk` exactly, with `npm ci --ignore-scripts` from its own lockfile) and `worker-cloud` (`worker` plus that `node_modules`). A plain `docker build` still builds `worker`. The lockfile is generated, and the image built, only with the developer's go-ahead.
- **Compose.** `worker-cloud` is in the `cloud` profile only (`docker compose --profile cloud`). It runs with `TESTGRID_WORKER_CLOUD=browserstack`, no local engines and one slot, on the `internal` network plus `cloud-egress`, the only network with outbound internet. The API gets `TESTGRID_BROWSERSTACK_ENABLED`, the credentials and the two caps; all empty or default unless the developer exports them.
- **Routing.** Every BROWSERSTACK target goes to `tg.targets.browserstack` (routing key `executor.browserstack`); only the cloud worker consumes it, so a default worker never sees one.
- **One attempt.** The executor checks, in order: the claim's profile and engine, the daily budget (`cloudBudget`, N45), the credentials and the SDK, and completes `INFRA_ERROR`/`CONFIG` on the first that fails, before anything is launched. It then writes `browserstack.yml` (mode 0600, no credentials) into a fresh temp folder, runs the SDK's runner there with `playwright test --config=<absolute path> …` (the same arguments as a local run), and deletes the folder afterwards. Credentials go to the child through its environment only, and the access key is added to the redactor's secrets.
- **Session ids.** With `TG_BROWSERSTACK_SESSIONS_FILE` set, the shop suites' test fixture asks the remote browser for its session details (`browserstack_executor: getSessionDetails`) and appends `{hashed_id, build_hashed_id}` to that file. After the run the executor records each new session with `POST /internal/v1/attempts/{id}/external-session` (contracts §7) and marks it passed or failed through the REST client. Both steps are best effort: a failure is logged and never changes the attempt's result.
- **Still to confirm live (T7):** the SDK's literal yml keys (`buildName`, `projectName`), how `--project=<engine>` combines with the yml `platforms`, whether the SDK also marks status itself, and the Local binary's download on first start. What T7 found is in §11.

## 9. The metadata sync (PRD-09 T5)

- **Client** (`api/…/cloud/BrowserStackClient.java`): the API's twin of the worker's REST client (§7), with the same rules: basic auth only in the header, ids checked as 40 hex before they enter a path, a token bucket (burst 5, 4 a second), 10 s per request and no redirects, up to 4 attempts for 429 (`Retry-After` when sent, refused above 60 s; otherwise 1, 2, 4 s ±20 %), 5xx, network errors and timeouts. 401 and 403 are `CONFIG` and never retried; 404 is `UNKNOWN`. It reads only `hashed_id`, `status`, `build_hashed_id` and `browser_url` of a session, and `hashed_id`, `name` and `status` of a build: `public_url` is never even parsed.
- **Sync** (`ExternalSessionSync`, every `testgrid.browserstack.sync.interval-ms`, default 15 s): only when BrowserStack is available (enabled and both credentials set), so a deployment without credentials starts no thread and calls nothing. Each pass reads up to 20 sessions of **ended** attempts from the last day that were never read, or were still `running` more than 30 s ago: `GET /automate/sessions/{id}.json`, then, once per build per pass, `GET /automate/builds/{id}.json`.
- **Verified** (AC-3): BrowserStack places the session in the build the worker recorded, and that build's name is `testgrid-<runId>`, the name the worker gave it in `browserstack.yml`. Only a verified session keeps its dashboard link; an unverified one keeps its status and a warning in the log.
- **Failures:** `CONFIG` (wrong or refused credentials) and `NETWORK` (rate limit, 5xx, timeout after the client's own retries) end the pass, and the next interval tries again, so wrong credentials cost one request per interval. A `404` or an unexpected answer gives that session up (`fetched_at` set, no status).
- **Status:** BrowserStack's status is stored and shown, but never decides a target's status (contracts §2.5).
- **Tests** (`BrowserStackClientTest`, `ExternalSessionSyncTest`, `CloudStatusMappingTest`): a loopback mock (`api/src/test/…/support/BrowserStackMock.java`) answers with the same fixture files as the worker's mock, for success, 401, 403, 429 with and without `Retry-After`, a too-long `Retry-After`, 503, a slow answer and 404. `testgrid.browserstack.sync.api-url` accepts only `https://api.browserstack.com` or a `http://127.0.0.1:<port>` mock.
- **Network:** the API is on the Compose `edge` network, which has outbound internet; it calls only `api.browserstack.com`.

## 10. In the dashboard (PRD-09 T6)

- **New-run dialog:** a "Cloud profiles" group lists the manifest profiles from `GET /capabilities` (`browserstack.profiles`). Nothing is preselected (each profile is a paid session). Without BrowserStack the whole group is disabled, and `browserstack.reason` is shown under it as visible text and is the group's accessible description, so keyboard and screen-reader users get the reason too (a hover-only tooltip would hide it from them). Engines and profiles count together against the 3-target limit.
- **Cloud targets** carry a "Cloud" tag and are named by `profileKey` in the matrix, the header (`Targets`), the rerun button, the case drawer and the timeline; never by the profile's launch engine.
- **Cloud sessions** (run detail, only for a run with a cloud target): one row per recorded session with BrowserStack's status as it said it, TestGrid's status (contracts §2.5), and "Open in BrowserStack" (new tab, `noopener noreferrer`) only when the session is verified. While an ended attempt's session hasn't been read yet, the list refreshes every 15 s for up to 10 minutes.
- **Error messages** (`web/src/runs/cloudErrors.ts`): the API's `422 executor-unavailable` details and the cloud worker's error messages are sorted into credentials (401/403, missing keys), budget (per-run, per-day, parallel limits), rate limit (429), worker setup and "off on this deployment", each with what to do. They are shown in the dialog's error and under the failed attempt.
- **Tests:** Vitest component tests with a mocked API (`CloudNewRun.test.tsx`, `CloudRunDetail.test.tsx`, `cloudErrors.test.ts`, `newRunForm.test.ts`) and a live Playwright spec on the stack without credentials (`web/e2e/cloud.spec.ts`, CLOUD-001), both with axe.

## 11. Live findings (PRD-09 T7, 2026-12-03)

Four live attempts with the developer's own account, 1 session per run and 4 per UTC day (N45). None reached a test, so **no browser session was opened**; BrowserStack shows three TestHub (Observability) builds without sessions. Logs, with the username removed: `docs/evidence/raw/prd-09-live/`.

| Attempt | What the SDK did | Cause and fix (commit `654336c`) |
|---|---|---|
| 1 (`TIMED_OUT`) | Downloaded the Local binary into `~/.browserstack`, then `spawnSync … EACCES`, retried until the suite timeout | Docker mounts tmpfs `noexec`. `~/.browserstack` is now its own exec tmpfs; `~/.browserstack/cli` stays `noexec` |
| 2 (`INFRA_ERROR`) | "Local binary started successfully", TestHub started, then `EROFS … /app/worker/browserstackSetupConfig.json` | The SDK writes beside the Playwright config it is given; the worker root is read-only. Each attempt now gets a wrapper config (absolute `testDir`s, `workers: 1`) and a `package.json` in its own folder |
| 3 (`INFRA_ERROR`) | Ran `npx playwright` from that folder; npm reported `playwright@1.65.2` "will be installed", then `sh: playwright: Permission denied` | No `node_modules` there, so npx fetched Playwright from the registry; the noexec `HOME` stopped it running. `node_modules` is now linked into the folder (the pinned 1.65.1), and the SDK runs with `npm_config_offline=true`, so npm can never fetch (checked offline in the image: with the link 1.65.1, without it `ENOTCACHED`) |
| 4 (`INFRA_ERROR`, `CONFIG`) | Playwright 1.65.1 started; the SDK rewrote the config into `playwright-browserstack-sdk.config.ts` (disabling video and trace for remote sessions), then `Error: No tests found` | **Likely cause, fix not yet seen live.** The SDK collects test files and rebuilds projects relative to the config's folder (`collectFilesForProject`, `toTestMatchPath` in `modifyPlaywrightConf.js`), and the wrapper pointed `testDir` outside it. The attempt folder is now laid out like an ordinary project: a copy of `suites` (Playwright resolves a linked `testDir` to its real path), the `node_modules` link, and a config with the original relative `testDir` and only the browser projects. Checked offline in the image: `npx` (offline) from the folder lists exactly the 6 checkout-smoke tests as `checkout-smoke.spec.ts` |

Also learned:

- **Two downloaded binaries, not one.** Besides the Local binary, the SDK downloads an optional "Binary CLI" (`binary-linuxstatic-arm64`) from `sdk-assets.browserstack.com` into `~/.browserstack/cli`. It is kept `noexec`; the SDK then logs "running in direct flow", its documented fallback.
- **Every Playwright worker is a BrowserStack session.** The worker's config runs 3 workers; the wrapper forces 1, so an attempt normally opens one session (a retried test may restart the worker, and with it the session).
- **Setup time:** the SDK and the tunnel take about 25 s before the first test, so cloud attempts get `CLOUD_STARTUP_MS` (60 s) on top of the suite timeout.
- **What worked live:** the credentials (TestHub builds were created), the Local tunnel, `browserstack.yml` being read from the attempt folder, the access key masked as `[REDACTED]` in the SDK's own output, and the budget guard: a fifth claim was refused with `CONFIG` ("4 of 4 used today") without starting the SDK.
- **Not seen live:** a test on a remote browser, `getSessionDetails`, session recording and marking, and the API's verification and link (covered by the mocked tests only).

### Steps to verify the rest live

1. Rebuild `worker-cloud` (`docker compose -f infra/compose/compose.yaml --env-file .env --profile cloud build worker-cloud`). If attempt 4's error comes back, run the SDK once with the attempt folder kept (comment out the `rmSync` locally) and read `playwright-browserstack-sdk.config.ts`.
2. Export the credentials in your own shell (never `.env`), then start the API and cloud worker: `TESTGRID_BROWSERSTACK_ENABLED=true BROWSERSTACK_MAX_SESSIONS_PER_RUN=1 BROWSERSTACK_MAX_SESSIONS_PER_DAY=4 docker compose -f infra/compose/compose.yaml --env-file .env --profile cloud up -d --wait api worker-cloud`.
3. Create one run with `{"executor":"BROWSERSTACK","profileKey":"bs-win11-chrome-latest"}` and `fixture PASS`.
4. Expect: the target `PASSED`; `GET /runs/{id}/external-sessions` lists one session with `remoteStatus` `passed`, `verified: true` and a `https://automate.browserstack.com/builds/…/sessions/…` link (within 15 s of the end); the BrowserStack dashboard shows build `testgrid-<runId>` with that session.
5. Scan for the key afterwards (database dump, all container logs, artifacts, repository) and remove the credentials from the stack (`docker compose … rm -sf worker-cloud`, then recreate `api` without them).

[sdk-integrate]: https://www.browserstack.com/docs/automate/playwright/getting-started/nodejs/integrate-your-tests
[sdk-local]: https://www.browserstack.com/docs/automate/playwright/getting-started/nodejs/local-testing
[project-config]: https://www.browserstack.com/docs/automate/playwright/project-config
[caps]: https://www.browserstack.com/docs/automate/playwright/playwright-capabilities
[session-details]: https://www.browserstack.com/docs/automate/playwright/get-session-details
[mark-status]: https://www.browserstack.com/docs/automate/playwright/mark-test-status
[rest-pw]: https://www.browserstack.com/docs/automate/playwright/rest-api
[rest-intro]: https://www.browserstack.com/docs/automate/api-reference/selenium/introduction
[rest-build]: https://www.browserstack.com/docs/automate/api-reference/selenium/build
[rest-session]: https://www.browserstack.com/docs/automate/api-reference/selenium/session
[rest-plan]: https://www.browserstack.com/docs/automate/api-reference/selenium/plan
[local-net]: https://www.browserstack.com/docs/local-testing/network-and-architecture

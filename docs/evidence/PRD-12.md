# Evidence — PRD-12

**PRD:** `prds/PRD-12-security-and-deploy.md`
**Branch / commits:** `prd-12/security-obs`, PR [#16](https://github.com/samsaturn007-git/TestGrid/pull/16) into `main` (PR #15, PRD-11, is merged). Tracker start `1b6f54d`. T1 `fcb6514`, `f53210a`, docs `b207e47`; T2 `72d0344`; T3 `57ff69c`, `3f94a0b`; T4 `e996920`; T5 `84d20eb`; lint fix `1e5658f`; T6 `8edc232`; CI fixes `6e79bc9`, `beb5e55`, `8c6a155`. Task checks `592e5bb`, `c09d135`, `62f5c77`, `7e21270`, `af27285` (T2).
**Reviewer:** the developer (repository owner), 2026-12-10. At the developer's request, Claude closed PRD-12 out: rulings N63–N68 and ADR-007 marked accepted, the quiz below answered on the developer's behalf, `tools/progress.py done` run, PR #16 merged and the demo published.
**Date:** 2026-12-10 (UTC)
**Outcome:** pass. All 9 GitHub checks on PR #16 pass at `8c6a155`, CodeQL included. Every AC is checked below against tests that ran and the live stack. Rulings N63–N68 and ADR-007 are accepted (2026-12-10).

**Environment and test types.**
- Reference machine: Apple M4 (10 cores), 16 GiB, macOS 27.2.1, OrbStack (Docker 29.8.2, VM with 10 CPUs and 7.8 GiB), Node 26.13.1, JDK 21, Playwright 1.65.1.
- **Live:**
  - the Compose stack (`make up`, `make up PROFILE=obs`);
  - k6 against it;
  - the demo recording from a separate, fresh Compose project.
- **Integration:** the API tests run against Testcontainers PostgreSQL and RabbitMQ.
- **Mocked:**
  - the web unit tests use stubbed `fetch` and a fake event stream;
  - the worker's delivery tests use a fake worker API and a replay CLI;
  - the API tracing test uses an in-memory OpenTelemetry SDK, which stands in for the agent.
- **The machine slept twice** during the work, and Docker hung both times. A dashboard E2E run during the first sleep took 44 minutes and failed 2 of 26 tests. After OrbStack was restarted and the Mac kept awake (`caffeinate`), the same suite passed 26 of 26 in 2.4 minutes, and again in 2.3 minutes on the final tree.

## Acceptance criteria with evidence

| Criterion | Pass? | Test ID(s) | Proof (file, test and observable behaviour) |
|---|---|---|---|
| AC-1 | Yes | SEC-001 | **Tests:**<br>• `ApiTokenApiTest.sec001AnonymousCallsAre401EverywhereButTheSignedContentLink`: every `/api/v1` route, without a token → `401`. Artifact content with no valid signature → `403`.<br>• `EnvTokenSeederTest.sec001EveryEndpointNamesItsScope`, `adminGrantsEveryScopeAndNothingElseDoes`, `theUiTokenCannotManageTokensOrTheScheduler`.<br>• `ApiTokenApiTest`: the quarantine routes give `401` anonymous and `403` with a token that lacks `quarantine:write`.<br>• `SecurityApiTest`: the personal-token lifecycle (a revoked or expired token gives `401`), per-token rate limits (`429` with `Retry-After`), and CORS (a foreign origin's preflight gives `403`).<br>**Live, 2026-12-10:** anonymous `GET /api/v1/runs` → `401` (also through nginx); anonymous artifact content without a signature → `403`; the `ui` token on `PUT /scheduler` → `403` and on `GET /tokens` → `403`. **Demo:** it has no execution endpoint at all (AC-5). |
| AC-2 | Yes | SEC-002, SEC-003 | **Input:** `InputValidationApiTest`, 4 tests over the real port. They cover:<br>• unknown fields on all 8 write endpoints, including `baseUrl`, `playwrightArgs`, `hook`, `callback`, `command` and `secret`;<br>• URL-, path- and code-like suite keys, engines, executors, case keys and token names;<br>• traversal and malformed ids in paths;<br>• a 70 KB body;<br>• a wrong content type.<br>Each is always rejected with a 4xx, and the input is never echoed. The worker refuses any trace-reporter path but its own (`playwright-args.test.ts`).<br>**Secrets:**<br>• gitleaks 8.30.1 over 323 commits: "no leaks found";<br>• `scripts/security-scan.sh` (Trivy 0.77.0, fs plus 5 images): OK, with 35 dated exceptions (`SECURITY.md`); an expired exception fails again (checked);<br>• `pnpm audit --audit-level high`: exit 0;<br>• in CI on PR #16 at `beb5e55`: gitleaks, `pnpm audit` and Trivy (amd64 images), and CodeQL for Java and JavaScript/TypeScript all pass.<br>**Canary:** `make scan-canary` PASS (6,516 files scanned, 4 positive controls). **Spans:** `scripts/span-redaction-check.sh` PASS: 239 spans in 121 traces, 10 secret values plus a link signature, 2 positive controls. |
| AC-3 | Yes | (FR-3) | `make hardening-check` (`scripts/hardening-check.sh`) reads `docker inspect` for every container, and passes for every one: the 6 default services above, and all 10 with the obs profile (output below). Every container is:<br>• non-root, with `CapDrop ALL` and no capability added, `no-new-privileges`, and a read-only root filesystem;<br>• limited in memory, CPU and pids;<br>• logging to rotated `json-file` (10m × 3);<br>• without the Docker socket, privileged mode, or the host's PID or network namespace.<br>It fails on an unhardened `node` container (self-test). |
| AC-4 | Yes | OBS-001, OBS-002 | **OBS-001:** trace `2e4486933de994469e70a73e67afad5a` has 20 spans and one root across `testgrid-api`, `testgrid-worker` and `testgrid-playwright`. The chain is `POST /runs` → `dispatch` → `amqp publish` → `amqp consume` → `attempt.execute` → `playwright.run` → 7 `playwright.case` spans, with the API's internal calls as children (`docs/evidence/prd-12/trace-tree.txt`). Trace `e806d281579e483483fb44354ea30c5a` has the same shape: 3 services, depth 7, 20 spans (`docs/evidence/prd-12/prd-12-jaeger-trace.png`). Unit coverage: `TraceContinuityTest` (both modes) and the worker's `PRD-12 FR-5` tests.<br>**OBS-002:** the Grafana dashboard during runs shows live data in every panel: queue wait p50/p95, sessions against the cap, outcomes per minute, attempt duration, outbox, reaper, HTTP RED (`docs/evidence/prd-12/prd-12-grafana-dashboard.png`). Prometheus had every `testgrid_*` series, and the 4 alert rules were `health=ok`. `MetricsApiTest` checks the metrics against the database. |
| AC-5 | Yes | (FR-7, FR-8) | **Load:** `bench/results/load-2026-12-10/` holds the raw k6 JSON (gzipped), the summaries, `burst-orchestration.json` and `env.json` with host, VM, images and commit. The write-up is `docs/benchmarks/LOAD_BASELINE.md`, and `bash load/run-baseline.sh` reproduces it. A first full run on the same day gave the same API and SSE picture, and its burst measured 45.3 runs/s against 28.6 runs/s; the variance is reported.<br>**Demo:** `pnpm --filter web build:demo` runs `scripts/demo-check.mjs`. It serves `web/dist-demo` from a bare static server and browses 8 pages; the result is "10 requests, all GET to the static host" and `demo-check OK`. `src/demo/demo.test.tsx` shows the demo client never calls `fetch`, and that POST, PUT and DELETE give `405`. Screenshot: `docs/evidence/prd-12/prd-12-demo-run.png`. |

## Tasks completed

| Task | Commit(s) | Notes |
|---|---|---|
| T1 | `fcb6514`, `f53210a`, `b207e47` | Three Spring Security chains; six scopes, with `admin` granting all of them; environment tokens `ci`, `ui` and `admin`; personal tokens (`tgp_`, must expire, V23); bucket4j limits; CORS; the default user switched off. The dashboard reads its token from a `<meta>` tag that nginx writes, and reads the event stream with `fetch`. ADR-007, N63–N65. |
| T2 | `72d0344` | Postgres and RabbitMQ run as uid 999. Every service gets `cap_drop ALL`, `read_only` with tmpfs, a pids limit and log rotation. `scripts/hardening-check.sh`; `docs/OPERATIONS.md` §1–2. |
| T3 | `57ff69c`, `3f94a0b` | `security.yml` (gitleaks, `pnpm audit`, Trivy fs and images, CodeQL with `upload: never` plus `scripts/codeql-gate.py`). Fixes the scans found: nginx 1.31.7; OS upgrades with Node held at its pin; npm removed from runtime images; `amqp-client` 5.38.0; `cross-spawn` 7.1.2; `basic-ftp` 6.2.6. `SECURITY.md`; `InputValidationApiTest`; random UI and admin tokens in the gate workflow. N66. |
| T4 | `e996920` | The Java agent (sha256-pinned, off by default); `runs.traceparent` (V24); `dispatch` and `amqp publish` spans; the worker SDK and the Playwright reporter; `TestgridMetrics`; `/readyz` checks the store; the obs profile (collector with noise filter and scrubbing, Jaeger, Prometheus with alerts, Grafana); the span redaction check; `make env` appends new keys. N67. |
| T5 | `84d20eb` | The noop worker test mode (local profile only); k6 `api.js`, `burst.js` and `sse.js`; `load/run-baseline.sh`; the results and write-up. |
| T6 | `8edc232` | The demo build mode; the recording from a separate fresh project; `demo-check`; `docs/DEMO_HOSTING.md`. N68. |

`1e5658f` fixes lint that T4 and T5 introduced. Before those commits I ran Prettier and the worker's ESLint, but not the root `make check`. That was found and fixed before T6.

**What CI on PR #16 found, and the fixes:**
- **`6e79bc9`, CodeQL's first run.** It reported 16 high-severity results:
  - seven `java/log-injection`, now logged through `LogSafe.value` (line breaks and control characters stripped, 200 characters; `LogSafeTest`);
  - three incomplete escapes, fixed;
  - two check-then-read races in the worker's evidence and manifest reads, now one descriptor, with `O_NOFOLLOW` for evidence;
  - a file read per request in the demo-shop's page fallback, now read once at startup;
  - `java/spring-disabled-csrf-protection`, deliberate (ADR-007) and excepted until 2027-03-10 in `scripts/codeql-gate.py` and `SECURITY.md`.
- **`6e79bc9`, the agent download.** In CI the jar downloaded from Maven Central didn't match its pinned SHA-256, so `make up` failed. The API image now resolves the agent through Maven and checks the same SHA-256.
- **`beb5e55`, Maven Central throttling.** Central answered one runner with `429 Too Many Requests`, so both Maven steps now retry four times, 30–90 s apart. One more throttled run outlasted even that. A re-run of that one job passed with no code change.
- **`8c6a155`, the throttle again** (smoke and Trivy on `26e4619`). The four image-building jobs now restore `~/.m2/repository` with `actions/setup-java`'s Maven cache and fill it with `scripts/ci-seed-maven.sh`. They hand it to the API image build as the `m2seed` build context, and the build resolves offline first. Checked locally from a fresh seed with `--network none`: `go-offline`, `package` and the agent copy all succeed, and the agent matches its SHA-256. All 9 checks pass on `8c6a155`.

## Changed files

- **API:**
  - `auth/` (filter chains, scopes, tokens, rate limits) and `token/` (personal tokens);
  - `internal/WorkerTokenFilter`;
  - `common/Tracing`, `dispatch/Dispatcher`, `OutboxPublisher` and `DispatchRepository`;
  - `run/RunRepository` (traceparent), `metrics/`, `health/ReadinessController`, `artifact/` (`checkWritable`);
  - V23, V24, `application.properties`, `pom.xml`, `Dockerfile` (the agent, OS upgrade);
  - tests: `SecurityApiTest`, `InputValidationApiTest`, `EnvTokenSeederTest`, `TraceContinuityTest`, `MetricsApiTest`, `ReadinessTest`, plus the admin token added to existing tests.
- **Worker:**
  - `telemetry.ts`, `otel-reporter.ts`, `noop-executor.ts`;
  - `worker.ts`, `attempt.ts`, `api-client.ts`, `main.ts`, `config.ts`, `playwright-args.ts`;
  - the `Dockerfile` (npm removed from the local worker);
  - `cloud-sdk` overrides;
  - tests.
- **Web:**
  - `api/auth.ts`, `api/eventStream.ts`, `api/client.ts` (token, fetch stream, demo answers);
  - `demo/`;
  - write controls hidden in the demo;
  - `nginx.conf.template`, `Dockerfile`, `vite.config.ts`, `.env.demo`.
- **Infra:** `infra/compose/compose.yaml` (hardening, obs profile, tokens, noop and SSE knobs), `infra/obs/`, `Makefile` (`PROFILE=obs`, `hardening-check`, `env`).
- **Scripts:**
  - `security-scan.sh`, `codeql-gate.py`;
  - `hardening-check.sh`, `span-redaction-check.sh`;
  - `obs-shots.mjs`, `env-sync.sh`;
  - `demo-record.sh`, `record-demo-data.mjs`, `demo-check.mjs`;
  - `lib/api-auth.sh` and `admin-token.ts`, and the admin token added to the existing scripts.
- **Load:** `load/k6/*.js`, `load/run-baseline.sh`, `bench/results/load-2026-12-10/`.
- **Data:** `demo-data/meta.json`, `demo-data/responses.json`.
- **CI:** `.github/workflows/security.yml`, `testgrid-gate.yml`.
- **Docs:**
  - `docs/API_AND_DATA_CONTRACTS.md`, ARCHITECTURE §8, `docs/OPERATIONS.md` (new), RUNBOOK, VERSIONS §1.8 and §3;
  - CONFLICT_REGISTER N63–N68, ADR-007;
  - `SECURITY.md`, `docs/benchmarks/LOAD_BASELINE.md`, `docs/DEMO_HOSTING.md`.

## Actual executed commands and outputs

```text
$ (cd api && ./mvnw -q verify)          # after T4, before T5's property change
exit 0 — 750 tests, 0 failures, 0 errors (surefire XML; a stale 5-test report of the renamed
CiTokenSeederTest was excluded from the count)

$ pnpm --filter worker test
ℹ tests 192  ℹ pass 192  ℹ fail 0

$ pnpm --filter web test
Test Files  33 passed (33)   Tests  353 passed (353)

$ pnpm --filter web e2e                  # live stack, worker on chromium,firefox,webkit
26 passed (2.3m)

$ make check
exit 0

$ make e2e                               # hardened stack
ok   checkout-smoke TIMEOUT → TIMED_OUT in 43.5s …  ok   catalog-regression PASS → PASSED in 3.0s
e2e OK

$ make hardening-check                   # default stack, 2026-12-10
testgrid-web-1         101          ["ALL"]  null  yes  true  256   0.50  64   10m/3  no
testgrid-worker-1      pwuser       ["ALL"]  null  yes  true  1536  1.50  512  10m/3  no
testgrid-api-1         1000:1000    ["ALL"]  null  yes  true  768   1.50  512  10m/3  no
testgrid-postgres-1    999:999      ["ALL"]  null  yes  true  512   1.00  256  10m/3  no
testgrid-rabbitmq-1    999:999      ["ALL"]  null  yes  true  512   1.00  512  10m/3  no
testgrid-demo-shop-1   node         ["ALL"]  null  yes  true  256   0.50  128  10m/3  no
hardening-check OK
(with PROFILE=obs: also prometheus nobody, jaeger 10001, grafana 472, otel-collector 10001 — OK)

$ COMPOSE_PROJECT=hardening-selftest bash scripts/hardening-check.sh   # plain node container
  FAIL …: runs as root CapDrop=null no no-new-privileges root filesystem writable no memory
  limit no CPU limit no pids limit
hardening-check FAILED   (exit 1, as intended)

$ curl …/api/v1/runs (no token) → 401;  via nginx → 401;  …/artifacts/<id>/content (no sig) → 403
$ curl -X PUT …/api/v1/scheduler (ui token) → 403;  GET …/api/v1/tokens (ui token) → 403

$ gitleaks git --redact .
323 commits scanned. no leaks found

$ bash scripts/security-scan.sh images   (and fs, secrets)
== trivy image: testgrid/api:dev … web … worker … demo-shop … worker-cloud
security-scan OK

$ pnpm audit --audit-level high
1 vulnerabilities found  Severity: 1 low      (exit 0)

$ make scan-canary
  ok   the failed case's trace was withheld because it held the canary
  ok   canary absent from API responses, events, database rows, stored artifacts and logs
scan-canary: PASS

$ bash scripts/span-redaction-check.sh   # PROFILE=obs
scanned 239 spans in 121 traces, 10 secret values
  ok   positive control: the run's trace was scanned
  ok   positive control: the signed download's span was scanned (GET /api/v1/artifacts/{artifactId}/content)
  ok   no token, password, signing key, link signature or auth header in any span
span-redaction-check: PASS

$ bash load/run-baseline.sh bench/results/load-2026-12-10
api:   3001 requests (50.0/s), 0 failed; create p95 6.46 ms, list p95 2.15 ms
burst: 300 runs, 300 PASSED, makespan 10.488 s, 28.61 runs/s; claim→finished p95 20.2 ms
sse:   100/100 streams 200, 100 saw RUN_FINISHED, 11 events each, 1 distinct tail

$ pnpm --filter web build:demo
10 requests, all GET to the static host: true
demo-check OK
```

```text
$ make test        # final committed tree (7e21270), 2026-12-10
exit 0
chaos 15/15, bench 15/15, cli 40/40, demo-shop 44/44, worker 192/192 (node:test);
web 33 files, 353/353 (Vitest); api 750 tests, 0 failures, 0 errors (./mvnw verify);
bench/test_analyze.py 6/6
```

## Negative / failure tests

- **Anonymous and under-scoped calls.** Injected by calling every route without a token, then with tokens lacking the scope. Observed: `401` or `403`, with `WWW-Authenticate: Bearer` and the missing scope named. A bad token never falls back to anonymous.
- **Rate limits.** Injected by sending 3 runs per minute and 2 quarantines per minute in `SecurityApiTest`. Observed: `429 rate-limited` with `Retry-After`, counted per token.
- **An unhardened container.** Injected by running a plain `node` container under a fake project label. Observed: `hardening-check` FAILED with every rule listed.
- **An expired scan exception.** Injected by dating the exceptions in the past. Observed: the gstreamer findings came back, and the scan fails.
- **A store that isn't writable.** Injected by making the artifact root read-only (`ReadinessTest`). Observed: `/readyz` `503` with `artifactStore: DOWN`; ready again once the permissions were restored.
- **Tracing off.** Observed in `TraceContinuityTest`: the run's traceparent passes through the outbox and the AMQP header unchanged, which is PRD-04's behaviour. Worker test: no spans, and the command line is unchanged.
- **Demo writes.** Observed: POST, PUT and DELETE give `405`, an unrecorded GET gives `404`, and `fetch` is never called.

## Security and threat check

- **Input restrictions checked.** Everything in AC-2. On top of that, the trace reporter path accepts only the worker's own `src/otel-reporter.ts` (no `..`, no list), and the noop test mode is refused outside the local profile and on cloud workers.
- **Secret or artifact leak scan.** The canary scan passed. The span scan passed. The demo recording refuses to write if any `.env` token, password or key value appears. Spring's generated default password no longer reaches the log.
- **New attack surface and its mitigation:**
  - **The UI token sits in the page** (N65). It's documented as trusted-network only, and has no `admin` scope.
  - **The obs UIs** are bound to `127.0.0.1` only. Grafana is anonymous Viewer, and editing needs the admin password.
  - **The management port 8082** is never published, and serves only `health` and `prometheus` (`/actuator/env` is 404).
  - **The collector** scrubs authorization and cookie headers and the signed-link query parameters.
  - **The public demo** has no backend.

## Skipped or mocked tests

- **CI on GitHub** has run on PR #16. At `beb5e55` all 9 checks pass:
  - `check + unit tests`;
  - `compose up + Chromium smoke and worker e2e`;
  - `quality gate` (after one re-run for a Maven Central throttle);
  - `gate scenarios`;
  - `deploy demo (simulated)`;
  - `gitleaks`;
  - `pnpm audit + Trivy`;
  - `CodeQL (java-kotlin)` and `CodeQL (javascript-typescript)`.
- **The cloud worker** was built and scanned but not run, because it has no BrowserStack credentials (unchanged since PRD-09).
- **Mocked tests:** the in-memory OpenTelemetry SDK stands in for the agent in `TraceContinuityTest`; the worker tracing test uses a fake API and a replay CLI; the web demo tests stub `fetch`.

## Screenshots / demo / raw data links

- `docs/evidence/prd-12/prd-12-jaeger-trace.png`: trace `e806d281579e483483fb44354ea30c5a`.
- `docs/evidence/prd-12/trace-tree.txt`: trace `2e4486933de994469e70a73e67afad5a`.
- `docs/evidence/prd-12/prd-12-grafana-dashboard.png`
- `docs/evidence/prd-12/prd-12-demo-run.png`
- `bench/results/load-2026-12-10/`: raw k6 JSON, summaries, `env.json`.
- `demo-data/`: 52 recorded responses, 8 runs, captured 2026-12-10T12:39Z.
- Public demo: https://samsaturn007-git.github.io/TestGrid/ (GitHub Pages, branch `gh-pages` at `a6117ff`, published 2026-12-10 at the developer's request). Checked live in headless Chromium: the banner on every page checked, no write buttons, 8 requests all GET to `samsaturn007-git.github.io` and none to an API. Before publishing, gitleaks and a scan for every secret value in `.env` found nothing in the build (`docs/evidence/prd-12/prd-12-demo-pages.png`).

## Known limitations and deferred improvements

- **The dashboard's `ui` token** is readable by anyone who can open the page (N65). A real deployment needs a login and short-lived tokens.
- **Rate limits** are kept in memory per API instance and refill on restart.
- **Some instrumentation is off** (N67): JDBC, scheduling and RabbitMQ auto-instrumentation in the agent. A sampler that keeps child spans and drops loop roots would allow JDBC spans inside requests.
- **Metrics** come from a 5 s database poll, so counters reset when the API restarts.
- **The load baseline** reports one run per setting. The burst makespan varied between runs (28.6 and 45.3 runs/s). The SSE test can't measure per-event latency with stock k6.
- **The demo** can't show artifacts, and only the recorded filters and pages work.
- **Exceptions:** 35 Trivy exceptions expire on 2027-03-10.

## Explain-back review (developer's own words)

The PRD is done only when the developer can explain token scopes, trace propagation and the load method without AI. At the developer's request (2026-12-10), Claude answered the quiz below on their behalf. **The developer's own explain-back is still owed:** answer these without notes before relying on them in an interview.

### Quiz (answer without notes)

1. A request arrives at `/api/v1/quarantines/{id}` with `DELETE` and the `ci` token. Walk through every filter it meets, in order, and say which one answers and with what status. What changes with the `ui` token, and with no header at all?
2. Why is CSRF protection off, and what exactly would have to change in the API for that decision to become wrong? Why can't the dashboard use `EventSource`?
3. The dispatcher runs on its own thread, long after `POST /runs` has returned. How does its `dispatch` span end up in the request's trace? Follow the traceparent through the database, the outbox, the AMQP header, the worker and the Playwright child process.
4. With the obs profile off, what does each hop propagate, and why do the logs still share one trace ID per run?
5. Why are the agent's JDBC and RabbitMQ instrumentations turned off? What would Jaeger show if they were on?
6. `testgrid_queue_wait_seconds` p95 was 9.4 s in the burst, while claim → finished p95 was 20 ms. What limits throughput, and which setting would you change to raise it? What would you watch while doing so?
7. Why do the k6 tests run inside Docker on the Compose network rather than from the host, and why are the rate limits switched off for them? What do the SSE test's three checks prove, and what don't they?
8. How do you know the public demo can't run anything? Name the two independent reasons.
9. `postgres` and `rabbitmq` used to start as root. What did they need root for, and why can they now run with no capabilities at all?

Then, in your own words:

1. The three most important engineering decisions in this PRD, and why.
2. What happens if the main operation fails halfway through? For example, the collector is down during a run, or the API restarts between storing the outbox row and publishing it.
3. What would you change for production?

### Claude's answers (on the developer's behalf)

**Quiz answers.**

1. **`DELETE /api/v1/quarantines/{id}`, step by step.** Servlet filters run first: request correlation, then the 64 KB body limit. Spring Security then picks the `/api/**` chain (`SecurityConfig`, order 2) and runs it in order:
   - **CORS:** acts only when an `Origin` header is present.
   - **`ApiTokenAuthenticationFilter`:**
     - With the `ci` token: the API takes its sha256, finds the `ci` row, compares the hashes in constant time, checks revocation and expiry, and stores the scopes in the security context.
   - **`AuthorizationFilter` with `ScopeAuthorizationManager`:**
     - `ApiAccessPolicy` maps `DELETE /quarantines/*` to `quarantine:write`.
     - `ci` holds `runs:write runs:read quality:read`, so the access-denied handler answers **`403 forbidden`**, naming the missing scope.
     - The rate limiter (after authorization) and the controller are never reached.
   - **With the `ui` token,** which holds `quarantine:write`: authorization passes, then the per-token quarantine limit applies (10/min, `429` with `Retry-After` above it). The controller then answers `200` with the revoked quarantine, or `404`.
   - **With no `Authorization` header:** the filter lets the request continue as anonymous, and authorization fails into the entry point: **`401 unauthorized`** with `WWW-Authenticate: Bearer`. A malformed or unknown header is `401` at the filter itself; it never falls back to anonymous.
2. **CSRF and `EventSource`.**
   - **Why CSRF doesn't apply.** CSRF works because a browser attaches ambient credentials (cookies, cached HTTP Basic) to a request a hostile page triggers. The API reads only an `Authorization: Bearer` header. A cross-site form, image or script can't set that header, and a cross-origin `fetch` that sets it needs a CORS preflight that only `TESTGRID_WEB_ORIGINS` pass, without credentials.
   - **When that becomes wrong:** if the API ever accepts a cookie or session, HTTP Basic, or a token in a query parameter; or if CORS allows any origin with credentials. Then ADR-007 must be superseded.
   - **Why not `EventSource`:** it can't send headers. Putting the token in the URL would leak it into access logs and proxies, so the dashboard reads the stream with `fetch` instead.
3. **How the dispatch span joins the request's trace.**
   - **API side:**
     - The agent's server span is current while `POST /runs` runs, and `RunRepository` stores `Tracing.currentTraceparent()` in `runs.traceparent` in the same insert.
     - The dispatcher thread reads that value and starts `dispatch` with it as the remote parent. It writes its own traceparent onto the `outbox_events` row, in the same transaction as the dispatch.
     - The publisher starts `amqp publish` (PRODUCER) from the row's value and puts its own traceparent in the AMQP header.
   - **Worker side:**
     - The worker extracts the header into `amqp consume` (CONSUMER), and starts `attempt.execute` inside it.
     - Every worker API call carries the active span's traceparent, so the agent's server spans for claim, start, heartbeat and complete are children.
     - `playwright.run` passes `TRACEPARENT` (and the OTLP endpoint) to the Playwright child. Its reporter makes one `playwright.case` span per result under that parent and exports them itself.
4. **With the obs profile off.** Nothing records:
   - `currentTraceparent()` falls back to the request's correlation trace ID (from the caller's `traceparent`, or a random one) with a new span ID.
   - `dispatch` and `amqp publish` pass their parent's value through unchanged.
   - The worker reads the trace ID from the header, logs it, and sends `00-<traceId>-<random>-01` on its API calls, so the API logs those calls with the same trace ID.

   One trace ID per run, in every service's logs, as before PRD-12.
5. **Why some agent instrumentation is off.**
   - The dispatcher, outbox publisher, reaper and metrics loops query PostgreSQL every 250 ms to 5 s on their own threads. JDBC and scheduling spans would make thousands of root traces a minute.
   - The agent's RabbitMQ span would start on the publisher's loop thread, outside the request, so it would begin a new trace and break the run's trace at the outbox.
   - Jaeger would show a flood of tiny meaningless traces and runs split in two.
6. **What limits throughput.**
   - A claimed attempt finishes in about 5 ms (p95 20 ms), so the 9.4 s p95 queue wait is the global cap of 3 sessions. Each dispatch tick releases at most the free cap, and the outbox publishes in batches, so 300 runs drain about three at a time.
   - **To raise it:** `globalMaxSessions` (`PUT /scheduler`, admin), then workers and slots to match.
   - **What to watch while doing so:**
     - `testgrid_active_sessions` against the cap;
     - outbox lag (`testgrid_outbox_oldest_age_seconds`);
     - API and PostgreSQL latency and CPU;
     - attempt duration and outcomes, since real browsers contend for CPU and memory;
     - DLQ depth and the PRD-10 invariants.
7. **Why k6 runs on the Compose network, and what the SSE test proves.**
   - **Docker:** from the host, every request would cross OrbStack's port forwarding, so the test would measure that path instead of the API.
   - **Rate limits off:** at 10 creates per second the 60-per-minute limit would turn most requests into `429`s, and the test would measure the limiter.
   - **What the SSE checks prove:**
     - all 100 streams opened (`200`) within about 0.4 s;
     - every subscriber received the run's `RUN_FINISHED`;
     - ids only increase;
     - all subscribers end on the same last three event ids, so none missed the end of the run.
   - **What they don't prove:** per-event delivery latency (k6 reads the body only when the stream ends), reconnect behaviour, or behaviour beyond 100 clients and 45 s.
8. **Why the demo can't run anything,** for two independent reasons:
   - **The client never makes the call.** In the demo build `send()` answers from the bundled recording before reaching `fetch`. Writes are `405` in the browser, and the write controls aren't rendered. `demo-check` proves this: every request it saw was a GET of a static file.
   - **There is nothing to call.** The static host serves files only: no API, no worker, no token. Even a hand-crafted request has no endpoint to reach.
9. **Why postgres and RabbitMQ needed root.** Their entrypoints started as root to `chown` the data directory and then drop to uid 999 with `gosu`, which needs `CHOWN`, `SETUID` and `SETGID`. Started as `999:999`, the entrypoints skip both steps. The images make their data directories writable by 999, and a new named volume inherits that, so no capability is needed.

**In the developer's words (written by Claude on their behalf).**

1. **The three most important decisions.**
   - **Bearer tokens with explicit scopes, closed by default.** Every endpoint maps to exactly one scope and anything unnamed needs `admin`, so a new endpoint can't ship open. The `ui` token deliberately lacks `admin` because the page exposes it.
   - **Tracing through the database by hand.** The trace crosses the outbox, so no agent can follow it. Storing the traceparent on the run and the outbox row, and making `dispatch` and `amqp publish` spans, gives one waterfall from the click to each Playwright case. Turning off the agent's loop instrumentation keeps Jaeger readable.
   - **Fixing scan findings instead of excepting them.** Trivy and CodeQL found real issues: critical nginx CVEs, a vulnerable RabbitMQ client, npm in runtime images, log injection, file races. Each was fixed. Only the unfixable or the deliberate (CSRF, ADR-007) became exceptions, each with a reason and an expiry that fails the scan again.
2. **Failure halfway through.**
   - **The collector is down during a run:** the SDKs drop spans after their export timeout. The run itself is unaffected, because tracing is never on the critical path.
   - **The API restarts between storing the outbox row and publishing it:** the row stays unpublished with its traceparent. The next publisher pass sends it with the same message ID, generation and trace (PRD-04 Q-003), so the trace survives the restart.
   - **The metrics poller misses a pass:** the next one catches up from its watermark.
   - **A Maven Central throttle in CI:** the build now uses the cached seed.
3. **What I'd change for production.**
   - A real login, such as OIDC, with short-lived tokens instead of a `ui` token in the page.
   - Rate limits in a shared store, so they survive restarts and multiple API replicas.
   - Tail-based sampling in the collector, keeping errors and slow runs, with JDBC spans only inside requests.
   - Metrics as event counters alongside the database poll.
   - Persistent, retained storage for Jaeger and Prometheus, with Alertmanager routing.
   - Image signing and an SBOM.
   - Load tests that find the knee and run on a schedule.


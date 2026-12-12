# Operations runbook (PRD-12)

How the local stack is hardened, where its logs go, and how to check both. Recovery from dispatch and lease failures is in [`RUNBOOK.md`](RUNBOOK.md); setup is in [`SETUP.md`](SETUP.md).

## 1. Container hardening (FR-3)

Every service in `infra/compose/compose.yaml` gets the `x-hardening` block:

- `cap_drop: [ALL]` and `security_opt: no-new-privileges:true`;
- `read_only: true`, with a `tmpfs` for each directory the service must write;
- rotated `json-file` logs (§2).

Each service also has its own memory, CPU and pids limits.

| Service | User | Writable paths | Memory / CPU / pids | Networks |
|---|---|---|---|---|
| postgres | `999:999` (the image's `postgres`) | volume `pgdata`; tmpfs `/tmp`, `/var/run/postgresql` | 512 MiB / 1.0 / 256 | internal |
| rabbitmq | `999:999` (the image's `rabbitmq`) | volume `mqdata`; tmpfs `/tmp` | 512 MiB / 1.0 / 512 | internal |
| api | `1000:1000` (image `USER`) | volume `artifacts`; tmpfs `/tmp` | 768 MiB / 1.5 / 512 | edge, internal |
| web | `101` (nginx-unprivileged) | tmpfs `/tmp`, `/etc/nginx/conf.d` (the config rendered at start) | 256 MiB / 0.5 / 64 | edge |
| demo-shop | `node` | tmpfs `/tmp` | 256 MiB / 0.5 / 128 | internal, edge |
| worker | `pwuser` | tmpfs `/tmp`, `/home/pwuser`; 512 MiB `/dev/shm` | 1536 MiB / 1.5 / 512 | internal |
| worker-cloud (`--profile cloud`) | `pwuser` | tmpfs `/tmp`, `/home/pwuser` (+ exec `.browserstack`) | 1024 MiB / 1.0 / 256 | internal, cloud-egress |

Notes on these settings:

- **postgres and rabbitmq start as their own user.** Before PRD-12 they started as root, so the entrypoint could `chown` the data directory and then drop to uid 999. That needed capabilities. Both entrypoints skip that step when they already run as 999. The images make their data directories writable by 999, and a new named volume inherits that ownership.
- **Networks.**
  - `internal` is `internal: true`, so it has no route out.
  - The worker is on `internal` only. It reaches the API's worker port (8081, never published) and the demo-shop.
  - Published ports bind to `127.0.0.1`: API 8080, web 3000 and demo-shop 4173.
  - `demo-shop` is on `edge` only so that its loopback port can be published for the host-side checks (N9).
- **The artifact store is isolated.**
  - Only the API mounts the `artifacts` volume.
  - Workers upload through the internal API, under their lease (ADR-005).
  - Browsers download through `/api/v1/artifacts/{id}/content`, which needs a signed link.
  - No other container can read or write the store.
- **No Docker socket** is mounted anywhere, and no service is privileged or uses the host's PID or network namespace.
- **Browser sandboxes.**
  - The worker follows Playwright's Docker guidance: the official image, a non-root user, `init: true` (tini reaps browser processes), and a larger `/dev/shm`. It does not use the `--ipc=host` or `SYS_ADMIN` options that guidance mentions, because both weaken isolation.
  - Without user namespaces (`cap_drop: ALL`, `no-new-privileges`), Playwright starts Chromium with `--no-sandbox`, and Firefox logs that its sandbox is degraded. TestGrid adds no flags of its own, and clients can't pass any (ADR-003).
  - The container is therefore the isolation boundary, and only checked-in suites run against the allowlisted demo-shop ([`SETUP.md`](SETUP.md), engine notes).

**Check it.** With the stack up, `make hardening-check` runs `docker inspect` on every container of the `testgrid` project and fails if any container breaks one of these rules:

- runs as root;
- keeps or adds a capability;
- lacks `no-new-privileges`;
- has a writable root filesystem;
- lacks a memory, CPU or pids limit;
- has unrotated logs;
- mounts the Docker socket;
- is privileged;
- shares the host's PID or network namespace.

It checks what Docker applied, not what the YAML says. Point it at another Compose project with `COMPOSE_PROJECT=<name>`.

## 2. Logs and retention (FR-6)

- **Container logs** use the `json-file` driver, rotated at 10 MB with 3 files kept, so each container holds at most about 30 MB. `make logs` follows them, and `docker compose logs --since 1h <service>` reads back.
- **Format:**
  - The API logs JSON (Spring Boot structured logging, `logstash` format), with `requestId`, `traceId`, `runId`, `targetId`, `attemptId` and `workerId` in the MDC.
  - The worker logs JSON lines (pino) with `runId`, `targetId`, `attemptId`, `workerId` and `traceId`; token fields are censored by path.
- **Never logged:**
  - Raw tokens: API tokens, the worker service token and lease tokens are logged by name only.
  - Passwords.
  - `Authorization` headers.
  - Error text before redaction: the API and the worker both redact it (contracts §7).
  - Spring Boot's generated default password: the auto-configuration that would create it is turned off, because authentication is bearer tokens only (ADR-007).
- **Artifacts** expire after `TESTGRID_ARTIFACT_RETENTION` (7 days by default). They are purged hourly.
- **Database rows** (runs, events, audit) are kept. Pruning them is out of scope for the local stack.

## 3. Observability: `make up PROFILE=obs` (FR-5)

The profile adds four services, about 1.5 GiB in all. Each is hardened like the rest (§1) and has its UI on loopback only:

| Service | Image (pinned by digest) | Where |
|---|---|---|
| OpenTelemetry Collector | `otel/opentelemetry-collector-contrib:0.166.0` | internal only, OTLP/HTTP on 4318 |
| Jaeger | `jaegertracing/jaeger:2.23.0` (in-memory storage) | http://127.0.0.1:16686 |
| Prometheus | `prom/prometheus:v3.16.0` (2-day tmpfs storage) | http://127.0.0.1:9090 |
| Grafana | `grafana/grafana:13.4` (anonymous Viewer; admin password `GRAFANA_ADMIN_PASSWORD`) | http://127.0.0.1:3001, dashboard **TestGrid** |

Run `make up PROFILE=obs` to start it and `make down` to stop everything. Plain `make up` turns tracing off and starts none of these services. The settings that change between the two:
- `TESTGRID_OBS=true` turns on the API's Java agent (`OTEL_JAVAAGENT_ENABLED`).
- `TESTGRID_OTLP_ENDPOINT` points the worker's SDK at the collector.
- `make env` appends any new `.env.example` keys, such as `GRAFANA_ADMIN_PASSWORD`, to an existing `.env`.

**Follow one run.**
1. Create a run.
2. Read its trace ID from `runs.traceparent`, from any of its log lines (`traceId`), or from the `traceId` of a problem response.
3. Open `http://127.0.0.1:16686/trace/<traceId>`.

The trace is one waterfall across `testgrid-api`, `testgrid-worker` and `testgrid-playwright`:

```
POST /api/v1/projects/{projectId}/runs           testgrid-api (agent)
└ dispatch                                       testgrid-api (by hand: continues runs.traceparent)
  └ amqp publish                                 testgrid-api (by hand: sets the AMQP traceparent header)
    └ amqp consume                               testgrid-worker
      ├ POST /internal/v1/targets/{id}/claim     testgrid-api
      └ attempt.execute                          testgrid-worker
        ├ POST …/start, …/heartbeat, …/artifacts, …/complete   testgrid-api
        └ playwright.run                         testgrid-worker (passes TRACEPARENT to Playwright)
          └ playwright.case × each test result   testgrid-playwright (src/otel-reporter.ts)
```

These are left untraced on purpose (CONFLICT_REGISTER N67):
- **The agent's JDBC, Spring-scheduling and RabbitMQ instrumentation.** The dispatch loops would flood Jaeger with root spans, and the outbox hop is traced by hand instead.
- **Noise the collector drops:** `/healthz`, `/readyz`, `/actuator/*` and the worker registry's heartbeats.

**Metrics.**
- The API serves them on the management port (8082, never published): `/actuator/prometheus` and `/actuator/health`.
- Prometheus scrapes every 5 s. `TestgridMetrics` reads PostgreSQL every 5 s, so a scrape never touches the database.
- The full list is in ARCHITECTURE §8. In summary:
  - queue wait and attempt duration histograms;
  - attempts by status;
  - active sessions, the cap, and targets dispatched but not claimed;
  - unpublished outbox rows and the oldest row's age;
  - reaper reclaims;
  - DLQ depth;
  - SSE clients;
  - Spring's HTTP RED metrics.
- Counters start at zero when the API starts.

**Dashboard and alerts.**
- Grafana's **TestGrid** dashboard is `infra/obs/grafana/dashboards/testgrid.json`. Its data sources are provisioned read-only, and edits in the UI are not saved.
- Prometheus evaluates `infra/obs/alerts.yml`:
  - `TestgridOutboxLag`: the oldest unpublished row is over 30 s old.
  - `TestgridDeadLetters`: the DLQ depth is above 0 for a minute.
  - `TestgridSessionsAboveCap`
  - `TestgridApiDown`
- There is no Alertmanager, so the alerts show on Prometheus's Alerts page and nothing pages anyone.
- What to do when one fires is in [`RUNBOOK.md`](RUNBOOK.md) §2–4.

**No secrets in spans (SEC-002).**
- Span attributes are ids, keys and enums only. Error text, stdout and page content never become attributes.
- As a backstop, the collector deletes these attributes:
  - authorization, cookie and lease-token headers;
  - the value of any `sig`, `signature`, `token` or `key` query parameter.
- `bash scripts/span-redaction-check.sh` makes traffic that carries every secret it can, then searches every span Jaeger holds from the last 15 minutes for them. The traffic is:
  - a run created with the admin token (the worker then uses the service token and a lease token);
  - a call with the UI token through nginx;
  - a call with a wrong bearer token;
  - a signed artifact download.
- It has two positive controls, the run's trace and the download's span.

**Screenshots for evidence:** `node scripts/obs-shots.mjs <traceId> <dir>`.

## 4. Health (FR-6)

| Endpoint | Means | Used by |
|---|---|---|
| `GET /healthz` (8080) | the process serves; always `UP` | Docker's healthcheck: a database outage must not restart the API |
| `GET /readyz` (8080) | the database answers, the broker answers, and the artifact store is writable, each within 2 s; else `503` and which one is `DOWN` | operators, drills (D9), load-balancer style checks |
| `GET /actuator/health/liveness`, `/readiness` (8082) | Spring's probes, without details | Prometheus-side checks, future orchestration |

A `503` from `/readyz` names the failing dependency (`database`, `broker` or `artifactStore`). The fix is:
- **database or broker:** bring the dependency back. The API recovers on its own (PRD-10 D7–D9).
- **artifactStore:** check the `artifacts` volume, its owner (uid 1000) and the free space.

## 5. Troubleshooting (PRD-13 FR-5)

The first stop for "it doesn't work". Each row names the symptom you see, the cause, and the fix. Recovery from dispatch, lease and queue problems is in [`RUNBOOK.md`](RUNBOOK.md); first-time setup problems are in [`SETUP.md`](SETUP.md) §7.

| Symptom | Likely cause | Fix |
|---|---|---|
| `docker info` fails, or `make up` can't reach the engine | The Docker engine isn't running | Start OrbStack or Docker Desktop. On the reference Mac the engine is OrbStack, with an 8 GiB VM. |
| `make up` times out waiting on `api` | First build: Maven downloads the API's dependencies (1–2 min), or Maven Central is rate-limiting | `make logs`, then `make up` again; the build cache keeps what it already downloaded. |
| `make up` fails on `worker` with `required variable TESTGRID_WORKER_TOKEN` (or the UI or admin token) | An `.env` from before PRD-04 or PRD-12 | `make env` appends every missing key from `.env.example` with its fake value. |
| Any `/api/v1` call answers `401 unauthorized` | No bearer token, or a token that isn't in `.env` | Scripts read `TESTGRID_ADMIN_TOKEN` from `.env` (`scripts/lib/api-auth.sh`); the dashboard gets the UI token from nginx. Check that the API was started with the same `.env`. |
| `GET /readyz` answers `503` with one part `DOWN` | PostgreSQL, RabbitMQ or the artifact store is down | `make ps` shows which. `docker compose … start <service>`; running attempts recover through their leases (RUNBOOK §1). |
| `make demo` says the workers serve only `chromium` | `make demo` starts the worker with all three engines; a later `make up` set it back to `.env`'s `TESTGRID_WORKER_ENGINES` | Run `make demo` again, or set `TESTGRID_WORKER_ENGINES=chromium,firefox,webkit` in `.env`. |
| `make demo` reports `!` lines (reported only) | The database already holds history from earlier runs, so case health labels and failure categories differ from a fresh one (contracts §8.3, "Known effect") | Expected on a reused stack. For the exact first-run output: `make reset` (**deletes the local database volume**), then `make demo`. |
| A run stays `QUEUED` | No worker serves that engine, the global session cap is taken, or a dispatched message is parked | `make stuck-runs`, then RUNBOOK §3. |
| A target shows "lease expired" but stays `RUNNING` | The worker died; the reaper takes it within lease TTL + reaper interval (about 35 s) | Wait; the attempt becomes `ABANDONED` (`LEASE_EXPIRED`) and the target is retried (RUNBOOK §1). |
| Firefox targets end `INFRA_ERROR` / `BROWSER_LAUNCH` ("Could not find profile folder") | The worker's `HOME` isn't writable | Use the Compose worker; its `HOME` is a tmpfs owned by `pwuser` (SETUP.md, engine notes). |
| A drill, the benchmark or `make demo` fails after the laptop slept | The Docker VM froze during a run, so leases expired on wake | On macOS, `make chaos`, `make bench` and `make demo` hold `caffeinate -i`; keep the lid open, and rerun. |
| Jaeger shows no trace for a run | The stack was started without `PROFILE=obs`, or the trace is older than Jaeger's in-memory store | `make up PROFILE=obs` (or `make demo PROFILE=obs`), then create a new run (§3). |
| Grafana panels are empty | Prometheus has no data for the window yet; counters start at zero when the API starts | Widen the time range, or run `make demo` to create traffic. |
| `pnpm` fails with `Cannot find module …/corepack/v1/pnpm/12.21.0/bin/pnpm.cjs` | A broken Corepack cache | Delete `~/.cache/node/corepack/v1/pnpm/12.21.0` and retry. |
| Maven fails with an unsupported class file version | `java` is not JDK 21 | The Makefile uses Homebrew's `openjdk@21` when it exists; elsewhere set `JAVA_HOME` to a JDK 21. |
| A port is already in use | Another service on 3000, 8080, 4173, 16686, 9090 or 3001 | Change `WEB_PORT`, `API_PORT`, `DEMO_SHOP_PORT`, `JAEGER_PORT`, `PROMETHEUS_PORT` or `GRAFANA_PORT` in `.env`. |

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

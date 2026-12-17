# Pinned versions and resource budget

**Checked on:** 2026-11-19 (UTC), against the official sources linked in each row. Re-check before the PRD that first installs a component; update this file and the commit in the same PR (AGENTS.md: "never pin a library or image version from memory").

## 1. Versions to pin

| Component | Pin | First used | Why this one | Official source (checked 2026-11-19) |
|---|---|---|---|---|
| JDK | **Java 21 LTS** — Eclipse Temurin `21.0.13+9` (latest 21 GA build; a `21.0.13.1+2` respin was published 2026-11-18) | PRD-01 | AGENTS mandates Java 21; latest 21.x patch | [Adoptium API: latest 21](https://api.adoptium.net/v3/assets/latest/21/hotspot?architecture=aarch64&image_type=jdk&os=mac) · [Adoptium release versions](https://api.adoptium.net/v3/info/release_versions?release_type=ga&version=%5B21%2C22%29) |
| JDK image (API container) | `eclipse-temurin:21.0.13_9-jre-noble` (build stage: `21.0.13_9-jdk-noble`) | PRD-01 | matches the JDK pin | [Docker Hub eclipse-temurin tags](https://hub.docker.com/_/eclipse-temurin/tags?name=21.0.13) |
| Spring Boot | **4.1.2** (GA, 2026-10-22) | PRD-01 | latest GA; `4.2.0` is only at RC2. Requires Java 17+ (compatible up to 27), Maven 3.6.3+ | [GitHub releases](https://github.com/spring-projects/spring-boot/releases) · [System requirements](https://docs.spring.io/spring-boot/system-requirements.html) |
| Maven (via wrapper) | **Maven 3.9.16**, Maven Wrapper **3.3.4** | PRD-01 | latest 3.9.x GA; Maven 4 is still `4.0.0-rc-7` | [Maven Central: apache-maven metadata](https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/maven-metadata.xml) · [maven-wrapper metadata](https://repo.maven.apache.org/maven2/org/apache/maven/wrapper/maven-wrapper/maven-metadata.xml) |
| Node.js | **26.13.1** (v26 "Lithium", Active LTS since 2026-10-28, maintenance from 2027-10-20, EOL 2029-04-30) | PRD-01 | newest Active LTS; v24 "Krypton" entered maintenance on 2026-10-20 | [nodejs.org dist index](https://nodejs.org/dist/index.json) · [Node release schedule](https://github.com/nodejs/Release/blob/main/schedule.json) |
| Node image (worker/shop builds) | `node:26.13.1-bookworm-slim` | PRD-01 | matches the Node pin | [Docker Hub node tags](https://hub.docker.com/_/node/tags?name=26.13.1) |
| pnpm | **12.21.0** (npm `latest` dist-tag, 2026-11-13; `12.22.0` is tagged `next`) | PRD-01 | latest stable; `engines.node >=18` | [npm registry: pnpm](https://registry.npmjs.org/pnpm) · [GitHub release v12.21.0](https://github.com/pnpm/pnpm/releases/tag/v12.21.0) |
| Playwright (`@playwright/test`) | **1.65.1** (2026-11-13) — bundles Chromium 159.0.8154.6, Firefox 159.0, WebKit 27.2 | PRD-01 | latest stable; supports Node 22/24/26 | [GitHub release v1.65.1](https://github.com/microsoft/playwright/releases/tag/v1.65.1) · [npm registry](https://registry.npmjs.org/@playwright/test) · [System requirements](https://playwright.dev/docs/intro#system-requirements) |
| Playwright Docker image | `mcr.microsoft.com/playwright:v1.65.1-noble` (multi-arch: `-amd64` / `-arm64` variants exist) | PRD-01 (CI smoke) / PRD-03 (worker) | must equal the npm version exactly | [MCR tag list](https://mcr.microsoft.com/v2/playwright/tags/list) |
| PostgreSQL | **18.7** — image `postgres:18.7-bookworm` | PRD-01 | newest *mature* major. 19.0 was released today (2026-11-19); a `.0` on day one is not pinned for a project that must stay reproducible. Revisit at PRD-13. | [postgresql.org versions.json](https://www.postgresql.org/versions.json) · [Docker Hub postgres tags](https://hub.docker.com/_/postgres/tags?name=18.7) |
| RabbitMQ | **4.4.1** (2026-11-16) — image `rabbitmq:4.4.1-management` | PRD-04 | latest stable (4.3.8 is the previous series). Re-verify when PRD-04 starts. | [GitHub releases](https://github.com/rabbitmq/rabbitmq-server/releases) · [Docker Hub rabbitmq tags](https://hub.docker.com/_/rabbitmq/tags?name=4.4.1) |

Not pinned yet (pinned in their own PRD, after checking the official source that day): OpenTelemetry Collector, Prometheus, Grafana, Jaeger (PRD-12), k6 (PRD-12), BrowserStack SDK (PRD-09 T1).

### 1.1 PRD-01 tooling and libraries (checked 2026-11-19)

Exact versions in `package.json` files (no `^`), resolved in the single `pnpm-lock.yaml`. Source for npm packages: `https://registry.npmjs.org/<name>` (`dist-tags.latest`, release date, `peerDependencies`). Source for Maven artifacts: `https://repo.maven.apache.org/maven2/<group>/<artifact>/maven-metadata.xml`.

| Component | Pin | Note |
|---|---|---|
| TypeScript | **6.0.3** | `latest` is 7.0.2 (native compiler), but `typescript-eslint` 8.73.0 declares `typescript >=4.8.4 <6.1.0`. 6.0.3 is the newest version inside that range. Revisit when typescript-eslint supports 7. |
| ESLint / `@eslint/js` | 10.15.0 / 10.0.1 | flat config, `defineConfig` |
| typescript-eslint | 8.73.0 | `recommendedTypeChecked` with `projectService` |
| eslint-config-prettier / eslint-plugin-react-hooks / globals | 10.1.8 / 7.1.1 / 17.14.0 | |
| Prettier | 3.10.1 | 4.x is alpha only |
| `@types/node` | 26.6.6 | matches Node 26 |
| Express | 5.3.0 | demo-shop API |
| zod | 4.6.7 | demo-shop request validation |
| React / react-dom | 19.3.1 | demo-shop SPA and web placeholder |
| `@types/react` / `@types/react-dom` | 19.3.0 / 19.3.0 | |
| react-router | 8.5.2 (2026-11-18) | demo-shop routing; `engines.node >=22.22` |
| Vite / `@vitejs/plugin-react` | 8.3.8 / 6.3.0 | |
| Spotless Maven plugin | 3.11.0 | `spotless:check` bound to `verify` |
| google-java-format | 2.0.0 | via Spotless |
| Spring Boot starters | `spring-boot-starter-webmvc`, `spring-boot-starter-webmvc-test` (4.1.2 BOM) | project generated with start.spring.io for Boot 4.1.2 / Java 21 |
| Maven | **3.9.16** (pin kept) | Spring Initializr now generates 3.10.1 (GA on Maven Central, 2026-11-11). This repo keeps the 3.9.16 pin from §1. Moving to 3.10.x needs a separate, deliberate update. |
| API build-stage image | `maven:3.9.16-eclipse-temurin-21-noble` (checked 2026-11-20; image built 2026-09-26, ships JDK 21.0.12.1) | Build stage only, so no Maven distribution is downloaded during `docker build`. The wrapper's `wget` of it failed repeatedly on GitHub runners (runs 44617903084, 44618887379). Maven 3.9.16 matches the wrapper pin. The runtime stage stays on `eclipse-temurin:21.0.13_9-jre-noble`, and both target Java 21 bytecode. [Docker Hub maven tags](https://hub.docker.com/_/maven/tags?name=3.9.16-eclipse-temurin-21) |
| Web image | `nginxinc/nginx-unprivileged:1.30.6-alpine3.24` | newest *stable*-line tag on Docker Hub (nginx.org stable is 1.30.7; the image lags one patch). Runs as non-root on port 8080. [Docker Hub tags](https://hub.docker.com/r/nginxinc/nginx-unprivileged/tags) |
| Corepack in images | 0.36.0 (`npm install -g corepack@0.36.0`) | Node 26 images no longer bundle Corepack (checked: `node:26.13.1-bookworm-slim` has no `corepack`) |

**GitHub Actions** (latest release from `gh api repos/<repo>/releases/latest`, tag resolved to its commit SHA):

| Action | Release | Commit SHA |
|---|---|---|
| `actions/checkout` | v7.0.1 (2026-07-20) | `3d3c42e5aac5ba805825da76410c181273ba90b1` |
| `actions/setup-node` | v7.1.0 (2026-10-08) | `949feb2413d6458794dcd2491c4babbbce0c15c1` |
| `actions/setup-java` | v6.3.0 (2026-11-14) | `d1374f8ac74474200d16ef8ecee22c7ae7a51880` |
| `actions/upload-artifact` | v7.0.2 (2026-10-07) | `cf430e030ddbb5b0abf93d22962f4752f3646cd9` |

Re-checked 2026-11-24 for PRD-08's `testgrid-gate.yml`: `upload-artifact` v7.0.2 is still the latest release, and `gh api repos/actions/upload-artifact/git/ref/tags/v7.0.2` resolves directly to the commit above. The gate workflow reuses these four pins; `scripts/workflow-audit.sh` (`make workflow-audit`, run in CI) fails any `uses:` not pinned to a 40-hex SHA.

### 1.2 PRD-02 libraries (checked 2026-11-20)

Java libraries without a `<version>` in `api/pom.xml` come from the Spring Boot 4.1.2 BOM ([spring-boot-dependencies-4.1.2.pom](https://repo.maven.apache.org/maven2/org/springframework/boot/spring-boot-dependencies/4.1.2/spring-boot-dependencies-4.1.2.pom)). The BOM version wins over "latest", so Boot's tested combination stays intact.

| Component | Pin | Source and note |
|---|---|---|
| Flyway (`spring-boot-starter-flyway`, `flyway-database-postgresql`) | **12.4.0** (Boot BOM) | Maven Central `latest` is 13.13.0 (2026-11-19). Kept on the BOM version. Verified against PostgreSQL 18.7 in Testcontainers and Compose: connects, no unsupported-version warning. |
| PostgreSQL JDBC | **42.7.14** (Boot BOM) | |
| Spring JDBC (`spring-boot-starter-jdbc`, `JdbcClient`) | Boot 4.1.2 | Plain SQL, so `ON CONFLICT`, keyset queries and constraints stay visible (no JPA entities to leak into the API). |
| Testcontainers (`testcontainers-postgresql`, `testcontainers-junit-jupiter`, `spring-boot-testcontainers`) | **2.0.5** (Boot BOM; also Maven Central `latest`, 2026-04-20) | Uses the `postgres:18.7-bookworm` image from §1. Reaches OrbStack through `/var/run/docker.sock`. |
| springdoc-openapi (`springdoc-openapi-starter-webmvc-api`) | **3.2.0** (2026-10-24) | Release notes: "Spring Boot 4.1.x line (built on Spring Boot 4.1.2)". Added in T5 (API docs only, no UI). Emits OpenAPI 3.1.0 through swagger-core 2.2.55. [GitHub release v3.2.0](https://github.com/springdoc/springdoc-openapi/releases/tag/v3.2.0) |
| networknt `json-schema-validator` | **3.0.9** (2026-11-03) | Manifest validation (FR-2). Depends on Jackson 3 (`tools.jackson`), same major as Boot 4. Added in T1. |
| `openapi-typescript` | **7.13.0** (npm `latest`, 2026-02-11) | Pinned in `packages/contracts`. Declares `peerDependencies: typescript ^5.x` and the repo uses TypeScript 6.0.3, so `pnpm install` prints an unmet-peer warning. Checked in T5: it generates `src/api.ts` from the 3.1 spec, and the output passes `tsc --noEmit` under 6.0.3. Revisit when a release declares TS 6 support. |

### 1.3 PRD-03 libraries (checked 2026-11-20)

Source: `https://registry.npmjs.org/<name>` (`dist-tags.latest`, release date, dependencies). Exact versions, no `^`.

| Component | Pin | Source and note |
|---|---|---|
| `@playwright/test` | **1.65.1** (pin kept) | Re-checked: still npm `latest` (`next` is 1.66.0-alpha). The worker image is `mcr.microsoft.com/playwright:v1.65.1-noble` (§1), so npm and image match exactly. |
| pino | **10.4.0** (2026-10-02) | Worker JSON logs (FR-8). Ships its own types (`pino.d.ts`). Redaction through its bundled `@pinojs/redact`. |
| ajv | **8.20.0** (2026-04-24) | Worker-side manifest validation against the same `packages/contracts/schema/suite-manifest.schema.json` the API uses (draft 2020-12 via `ajv/dist/2020`), so there is one schema, not a zod copy of it. |
| zod | **4.6.7** (pin kept, still `latest`) | Worker: claim payload, environment and Playwright JSON report parsing. Same version as demo-shop. |
| API JSON logs | Spring Boot 4.1.2 built-in structured logging (`logging.structured.format.console`) | No new dependency: Boot's ECS/Logstash formats replace a separate Logback encoder. |

### 1.4 PRD-04 broker and client libraries (checked 2026-11-21)

| Component | Pin | Source and note |
|---|---|---|
| RabbitMQ | **4.4.1** (pin kept), image `rabbitmq:4.4.1-management` | Re-checked before PRD-04: still the newest non-prerelease on [GitHub releases](https://github.com/rabbitmq/rabbitmq-server/releases) (4.4.1 and 4.3.8 both 2026-11-16). Docker Hub tag updated 2026-11-17, multi-arch incl. arm64; pulled locally, `rabbitmq-diagnostics --version` prints 4.4.1, 448 MB. |
| Spring AMQP (`spring-boot-starter-amqp`) | **4.1.2** (Boot 4.1.2 BOM) | [spring-boot-dependencies-4.1.2.pom](https://repo.maven.apache.org/maven2/org/springframework/boot/spring-boot-dependencies/4.1.2/spring-boot-dependencies-4.1.2.pom): `spring-amqp.version` 4.1.2, `rabbit-amqp-client.version` 5.30.0. Added to `api/pom.xml` in PRD-04 T2; `mvn dependency:list` resolves `spring-rabbit` 4.1.2 and `amqp-client` 5.30.0. |
| Testcontainers RabbitMQ (`testcontainers-rabbitmq`) | **2.0.5** (Boot BOM) | Artifact exists on Maven Central (`testcontainers-rabbitmq-2.0.5.pom`, HTTP 200); same version as the Postgres module. Added in PRD-04 T2 (`org.testcontainers.rabbitmq.RabbitMQContainer`, image `rabbitmq:4.4.1-management`). |
| amqplib (worker) | **2.4.0** (npm `latest`, 2026-11-16) | [npm registry](https://registry.npmjs.org/amqplib): `engines.node >=18`, ships its own `index.d.ts` (no `@types/amqplib`; that package is at 0.10.8 for the old 0.10 line), no dependencies. It is five days old at check time; re-check on install (T3) and fall back to 2.3.3 if a regression has been reported. **Re-checked and installed in T3 (2026-11-21):** still `latest`; the issues closed since 2.4.0 (#872 recovery when listeners throw, #873 docs) concern the built-in reconnect option, which the worker doesn't use (it reconnects itself). `pnpm --filter worker add amqplib@2.4.0 --save-exact`. |

**PRD-04 memory budget** (§3): the default profile plus RabbitMQ is 4,864 + 512 = 5,376 MiB with 2 workers. The PRD-04 demo with `--scale worker=3` is 6,912 MiB of the 7.8 GiB OrbStack VM; don't run it alongside the `obs` profile.

### 1.5 PRD-05 web libraries (checked 2026-11-22)

Source: `https://registry.npmjs.org/<name>` (`dist-tags.latest`, `time.modified`, `peerDependencies`). Exact versions in `web/package.json`, no `^`. All of them accept the pinned React 19.3.1, Vite 8.3.8, TypeScript 6.0.3 and ESLint 10; `pnpm install` prints no unmet-peer warning for them.

| Component | Pin | Note |
|---|---|---|
| `react-router` | **8.5.2** (pin kept from §1.1) | Data router (`createBrowserRouter`; `createMemoryRouter` in tests). |
| `@tanstack/react-query` | **5.108.2** (2026-11-20) | Server state for every API read (FR-1). Peer `react ^18 \|\| ^19`. |
| `tailwindcss` / `@tailwindcss/vite` | **4.3.5** / **4.3.5** (2026-11-20) | CSS-first `@theme` reading the `--tg-*` variables from `docs/design/tokens.css`; Vite peer `^5.2 \|\| ^6 \|\| ^7 \|\| ^8`. |
| `@fontsource-variable/inter` / `@fontsource-variable/jetbrains-mono` | **5.3.0** / **5.3.0** (OFL-1.1) | Self-hosted Inter and JetBrains Mono, so the dashboard makes no font request to a third party. They register as `Inter Variable` / `JetBrains Mono Variable`; `tokens.css` lists those names first. |
| `vitest` | **5.1.1** (2026-11-18) | Peer `vite ^6.4 \|\| ^7 \|\| ^8`, `@types/node >=24`. Config in `web/vite.config.ts` (`vitest/config`). |
| `jsdom` | **31.0.1** (2026-11-13) | Vitest environment. No layout, so colour contrast is left to the Playwright axe run (T7). |
| `@testing-library/react` / `dom` / `user-event` / `jest-dom` | **16.3.3** / **10.4.2** / **14.6.13** / **8.0.0** | `jest-dom` 8 requires `vitest >=5 <6`. Under `NodeNext`, import `{ userEvent }` by name: the default import of this CJS package is its namespace. |
| `axe-core` | **4.14.1** (2026-11-16) | Called directly from Vitest (`web/src/test/axe.ts`). `vitest-axe` was not used: its last release, 0.1.0, is from 2025-01-22. `@axe-core/playwright` 4.14.0 (2026-11-19) is the candidate for the T7 browser run; re-check then. |
| `@axe-core/playwright` | **4.14.0** (2026-11-19) | PRD-05 T7 browser axe run (`web/e2e/a11y.spec.ts`). Re-checked 2026-11-22: npm `latest` is 4.14.0 (`next`/`rc` are prereleases). Depends on `axe-core ~4.14.0`, satisfied by the 4.14.1 above. |
| `@playwright/test` (web) | **1.65.1** | Same pin as the worker (§1), so the web E2E uses the Chromium build the worker already installs (`playwright install chromium`). |

**Rules**
- Images are pinned by full version tag; adding `@sha256:` digests is done in PRD-12 (supply-chain hardening).
- `.nvmrc`, `.tool-versions`, `package.json#packageManager` and `.mvn/wrapper/maven-wrapper.properties` must match this table (PRD-01 FR-3).
- The Playwright npm version and Docker image tag must be identical, or browser builds will not match.

### 1.6 PRD-09 BrowserStack packages (observed 2026-12-01, not installed yet)

| Package | Latest on npm | Notes |
|---|---|---|
| `browserstack-node-sdk` | **1.81.2** (pinned 2026-12-03 in `worker/cloud-sdk/package.json`; 1.81.0 was current at T1) | Official SDK for running Playwright on BrowserStack Automate. No install scripts; about 50 direct dependencies; license "SEE LICENSE IN LICENSE.md"; near-daily releases. Only in the opt-in `worker-cloud` image, from its own npm lockfile, never the pnpm workspace (CONFLICT_REGISTER N44). Re-check the version on the day the lockfile is generated. |
| `browserstack-local` | **1.5.17** (published 2026-11-25) | MIT, 4 dependencies; starts the BrowserStack Local binary. A dependency of the SDK (`^1.5.12`), not pinned separately. No install script: it downloads the binary at runtime, with no checksum check (`docs/integrations/browserstack.md` §5, N43). |

Source: `npm view browserstack-node-sdk@1.81.0`, `npm view browserstack-local`; the docs read are listed in `docs/integrations/browserstack.md`.

### 1.7 PRD-11 test libraries (checked 2026-12-07)

| Component | Pin | Source and note |
|---|---|---|
| matplotlib | **3.11.2** (PyPI `latest`, released 2026-09-11; checked 2026-12-08) | `bench/analyze.py` only (PRD-11 FR-7, N58). Installed into `bench/.venv` by `make bench-setup`, wheels only (the `cp314` macOS arm64 wheel exists). `bench/requirements.txt` pins it and what it resolved to that day: numpy 2.5.5, contourpy 1.4.0, pillow 13.0.0, fonttools 4.69.1, kiwisolver 1.5.1, cycler 0.12.1, pyparsing 3.3.3, python-dateutil 4.0.0, packaging 26.4, tzdata 2026.6. Python 3.14.5 (Homebrew). |
| jqwik | **not used** | Maven Central `latest` is 1.10.2 (2026-10-10), built against JUnit Platform 1.14; this repo runs JUnit 6.0.3 (Boot 4.1.2 BOM). Since 1.10 the project's user guide says it is not meant for AI coding agents. Property tests use the in-repo `PropertyCheck` harness instead (CONFLICT_REGISTER N60). |

### 1.8 PRD-12 security, scanning and observability (checked 2026-12-10)

Images for tools run from Docker are pinned by digest as well as tag (`tag@sha256:…`), so a moved tag can't change what runs.

| Component | Pin | Source and note |
|---|---|---|
| Spring Security | **7.1.2** (Boot 4.1.2 BOM, `spring-boot-starter-security`) | three stateless filter chains (ADR-007) |
| bucket4j (`com.bucket4j:bucket4j_jdk17-core`) | **8.23.0** (Maven Central `latest`) | per-token rate limits (FR-2) |
| RabbitMQ Java client (`com.rabbitmq:amqp-client`) | **5.38.0** (newest 5.x), overriding Boot's 5.30.0 via `rabbit-amqp-client.version` | 5.30.0 had four HIGH CVEs (fixed by 5.34.0), found by the Trivy image scan; remove the override once the Boot BOM catches up |
| Web image | **`nginxinc/nginx-unprivileged:1.31.7-alpine3.24`** (replaces 1.30.6, §1.1) | 1.30.6 had four CRITICAL and two HIGH nginx CVEs, and no fixed 1.30 image existed on 2026-12-10; 1.31.7 is mainline. The Dockerfile also runs `apk upgrade` |
| Base-image OS updates | `apt-get upgrade` (api, demo-shop, worker) / `apk upgrade` (web) at build time | the worker holds `nodejs`, which would otherwise move to 26.15.0 and break the Node pin; npm is removed from the `worker` and `demo-shop` runtime images |
| npm overrides | `cross-spawn@7` → **7.1.2** (pnpm, via eslint), `basic-ftp` → **6.2.6** (`worker/cloud-sdk`, via `@percy/*`) | `pnpm audit` and Trivy findings |
| Trivy | **0.77.0** `aquasec/trivy@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36` | `scripts/security-scan.sh`; also the Maven audit (N66) |
| gitleaks | **v8.30.1** `zricethezav/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f` (also `/opt/homebrew/bin/gitleaks` 8.30.1 locally) | git history scan |
| CodeQL action | **v4.39.6** = commit `819595899d1cfe1cc8699600736abce75d59edb3` (the annotated tag `ffc7fcb…` dereferenced) | `upload: never`, gated by `scripts/codeql-gate.py` |
| OWASP dependency-check | **not used** (13.0.0 is the newest) | needs an NVD API key, which would be a CI secret (N66) |
| OpenTelemetry Java agent | **2.34.0** (`io.opentelemetry.javaagent:opentelemetry-javaagent`, Maven Central), sha256 `da44154cea128257779c8a782b9651fd7c0c6aa177cd3810f9a867ac8509555d` (sha1 `38e1d452…` matches Maven Central's), 26,570,962 bytes | `ADD --checksum` in `api/Dockerfile`; bundles OpenTelemetry Java 1.68.0, while the app compiles against `opentelemetry-api` 1.62.0 from the Boot BOM (the agent bridges older API versions) |
| `opentelemetry-api`, `opentelemetry-sdk-testing` (API) | **1.62.0** (Boot 4.1.2 BOM's `opentelemetry-bom`) | manual spans (`Tracing`); in-memory SDK for tests only |
| OpenTelemetry JS (worker) | `@opentelemetry/api` **1.10.0**; `sdk-trace`, `core`, `resources`, `context-async-hooks` **3.1.2**; `exporter-trace-otlp-http` **0.302.0** (npm `latest` 2026-12-10, exact pins) | not `sdk-node`, which bundles gRPC and exporters the worker doesn't use |
| OpenTelemetry Collector | **0.166.0** `otel/opentelemetry-collector-contrib@sha256:3e18fe04181de50bdd72e23ad4a4d6214b54351e63d496f1c58127cc4541ad7f` | obs profile; contrib for the `filter` and `transform` processors |
| Jaeger | **2.23.0** `jaegertracing/jaeger@sha256:3823829974ccfc2485d2e48b165579091f32295022ae80ca49704e2f4834116e` | obs profile; searches answer on `/api/v3` only (v1 search is 404) |
| Prometheus | **v3.16.0** `prom/prometheus@sha256:e04987641b57704f408e31f6373ba4138ecf27cb4a165d24aabb6c38fddd0f06` | obs profile |
| Grafana | **13.4** `grafana/grafana@sha256:0dcf4655bb133fe9f477dadc16c89b28d3da234b4598221ea693c391ac0d68b2` | obs profile; on 2026-12-10 Docker Hub listed `13.4` and `13.4.0-slim` but no plain `13.4.0`, so the minor tag is pinned by digest |
| Micrometer Prometheus registry | Boot 4.1.2 BOM (`micrometer-registry-prometheus`) | `/actuator/prometheus` on the management port |
| k6 | **2.4.0** `grafana/k6@sha256:d41bb79cd8de5a7ad619b53570e3712633e8bff0937010a5c6c57a4747e7a276` | T5 load baseline, run from Docker (not installed locally) |

### 1.9 PRD-13 release and documentation tools (checked 2026-12-11)

All three run from Docker images pinned by digest, so nothing is installed locally and none of them enters the pnpm workspace or the Maven build. Versions are the newest non-prerelease GitHub release that day; digests were read with `docker buildx imagetools inspect`.

| Tool | Version and image | Used for |
|---|---|---|
| lychee | **0.24.2** (2026-05-01) `lycheeverse/lychee@sha256:e2d19e57cf6ab037026f20b8e449a1f30d9d7f81eef4194763aab2eab20bd28d` | `scripts/link-check.sh` (AC-2), offline by default |
| Syft | **1.57.2** (2026-11-16) `anchore/syft@sha256:e97e20b6e6d1699c60296b66ab337941724f9bd06ac279d893eda89601fc4b2a` | `scripts/release-assets.sh`: SPDX SBOMs of the source tree and the four default images (FR-8) |
| Redocly CLI | **2.90.0** (2026-12-10) `redocly/cli@sha256:8c134ba0428d68b3573b9b7d2637902718988f700b62e5f4638cef5049bdf196` | `docs/api/index.html` from `api/openapi.yaml` (`build-docs`, run with no network) |

Pillow 13.0.0 (already pinned in `bench/requirements.txt` as a matplotlib dependency) assembles the README GIF (`bench/make-gif.py`).

### 1.10 PRD-15 explainer provider (checked 2026-12-17)

| Component | Pin | Source and note |
|---|---|---|
| `com.anthropic:anthropic-java` | **3.24.0** | [Maven Central metadata](https://repo1.maven.org/maven2/com/anthropic/anthropic-java/maven-metadata.xml): `latest` and `release` 3.24.0 (last updated 2026-12-16). Anthropic's official Java SDK for the opt-in `anthropic` provider (ADR-009). Brings `anthropic-java-core`, `anthropic-java-client-okhttp`, OkHttp 4.12.0, Okio 3.6.0, Kotlin stdlib 2.3.21 (Boot BOM), Jackson 2.21.7 runtime modules (Boot BOM, beside Jackson 3) and victools `jsonschema-generator` 4.38.0 (`mvn dependency:tree`, 2026-12-17). Used only with an explicit key and base URL, never `fromEnv()`. |
| Default model | `claude-opus-5-5` | Anthropic's current default model ($4 / $20 per million tokens on 2026-12-17). The cost cap estimates at $5 / $25 (ceiling, covers a refusal fallback). `TESTGRID_EXPLAINER_MODEL` overrides it. |

### 1.11 Dashboard UI overhaul libraries (checked 2026-12-17)

Source: `https://registry.npmjs.org/<name>` (`pnpm view <name> version time peerDependencies`). Exact versions in `web/package.json`, no `^`. All accept the pinned React 19.3.1; `pnpm peers check` shows only the existing `openapi-typescript` / TypeScript 6 notice.

| Component | Pin | Note |
|---|---|---|
| `@tabler/icons-react` | **3.59.0** (MIT) | Icon set for the shell, palette and states (stroke icons, matching the Signal look). Tree-shaken per icon. `@phosphor-icons/react` 2.1.10 was tried first and dropped: its `exports` map lists `import` before `types`, so TypeScript's `NodeNext` resolution finds no declarations. |
| `motion` | **15.0.3** (MIT) | The sliding active indicator in the sidebar (`layoutId`). Loaded through `LazyMotion` (`web/src/app/motionFeatures.ts`), so its layout engine (~44 kB gzip) is a separate chunk after first paint. `MotionConfig reducedMotion="user"` honours the OS setting. |
| `cmdk` | **1.1.1** (MIT) | The ⌘K command palette (`web/src/app/CommandPalette.tsx`); Radix Dialog underneath, so focus is trapped and Escape closes it. Lazy chunk, prefetched 1.5 s after load. |
| `@radix-ui/react-tooltip` | **1.4.4** (2026-12-07, MIT) | Labels for the collapsed sidebar's icon-only links. 1.5.0 (2026-12-16) is newer but inside pnpm's minimum-release-age window; `pnpm add` offered to write `minimumReleaseAgeExclude` entries into `pnpm-workspace.yaml`, which was refused so the policy stays intact. Re-check after the window passes. |

Initial JS on `vite build`: 719 kB / 206.7 kB gzip, against 632 kB / 176.1 kB gzip on `main` before the overhaul (the >500 kB chunk warning already existed there).

## 2. Development machine (measured 2026-11-19)

| Item | Value | How measured |
|---|---|---|
| Hardware | Apple M4, 10 cores (4 performance + 6 efficiency), arm64 | `sysctl -n machdep.cpu.brand_string hw.ncpu hw.perflevel0.physicalcpu hw.perflevel1.physicalcpu` |
| RAM | 16 GiB (17,179,869,184 bytes) | `sysctl -n hw.memsize` |
| Disk free | 94 GiB of 228 GiB | `df -h /` |
| OS | macOS 27.2.1 (build 26B131) | `sw_vers` |

### Toolchain found on this machine vs the pins

| Tool | Found | Pin | Action before PRD-01 |
|---|---|---|---|
| Java default on `PATH` | OpenJDK 26.0.1 (Homebrew) | 21 | **Use JDK 21 for this repo.** Homebrew `openjdk@21` 21.0.11 is installed but not on `PATH`; upgrade it (or install Temurin 21.0.13) and select it per-repo. |
| Maven | not installed | wrapper | none — PRD-01 commits the Maven wrapper |
| Node | v26.0.0 | 26.13.1 | upgrade to 26.13.1 (26.0.0 predates the LTS line) |
| pnpm | 10.34.5 | 12.21.0 | use Corepack with `packageManager: "pnpm@12.21.0"` in PRD-01 |
| Docker CLI | 29.5.2 (context `orbstack`) | — | **No engine running:** `/Applications/OrbStack.app` is absent, so the daemon socket and the `docker compose` plugin symlinks are broken. Install/start a Docker engine before PRD-01 T5. |
| GNU Make | 3.81 | — | OK for the PRD-01 Makefile (avoid GNU Make 4-only features) |
| Python | 3.14.5 | 3.9+ | OK for `tools/progress.py` |
| git / gh | 2.54.0 / 2.96.0 (authenticated) | — | OK |

### Toolchain fixes applied 2026-11-19 (after PRD-00 sign-off)

| Tool | Before | After | Command |
|---|---|---|---|
| Node | 26.0.0 | **26.13.1** ✓ matches pin | `brew upgrade node` |
| JDK 21 | openjdk@21 21.0.11 | **21.0.13.1** ✓ (Homebrew build of the 21.0.13.1 respin) | `brew upgrade openjdk@21` |
| Docker engine | none | OrbStack 2.2.5 running ✓. Docker Engine 29.8.2 in an aarch64 VM with 10 CPUs and 7.8 GiB memory (within the ≤ 8 GiB budget); `docker run --rm hello-world` succeeds | `brew install --cask orbstack`, then first launch by the developer |
| `docker compose` | broken symlink | Docker Compose v5.5.0 ✓ | fixed by the OrbStack install |

| Corepack / pnpm | `pnpm` 10.34.5 and Corepack 0.34.1 came from an old nvm Node 20 install; four dangling `pnpm`/`pnpx`/`yarn`/`yarnpkg` links in `/opt/homebrew/bin` pointed to a removed Node 24 | Corepack **0.36.0** under Node 26 (`/opt/homebrew/bin/corepack`), `pnpm` shim → **12.21.0** ✓ | removed the dangling links, `npm install -g corepack@0.36.0`, `corepack enable pnpm` |

Side effect: Homebrew also upgraded a dependent formula, `opencode` 1.15.10 → 2.3.2.

Corepack 0.34.1 cannot launch pnpm 12, because pnpm 12 ships a native binary instead of `pnpm.cjs`. It also leaves a broken entry in `~/.cache/node/corepack/v1/pnpm/12.21.0`, so delete that folder if you see `Cannot find module …/pnpm.cjs`.

**Using JDK 21 in this repo** (the global default `java` stays 26). Run this before Maven commands; PRD-01's Makefile will set it automatically:

```bash
export JAVA_HOME=/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home
```

## 3. Resource budget

Planning limits, enforced as `mem_limit` / `cpus` in Compose from PRD-01 and hardened in PRD-12. Measured usage replaces these numbers once it exists.

| Budget item | Limit | Reasoning |
|---|---|---|
| Docker engine VM total | **≤ 8 GiB RAM, ≤ 6 CPUs** | leaves ~8 GiB for macOS, IDE, browser and the dashboard |
| `postgres` | 512 MiB, 1 CPU, `pids_limit: 256` | small dataset; tuned shared_buffers later if needed |
| `api` (JVM) | 768 MiB, 1.5 CPU, `pids_limit: 512` (`-XX:MaxRAMPercentage=75`) | Spring Boot + Flyway + Hikari pool |
| `web` | 256 MiB, 0.5 CPU, `pids_limit: 64` | static Vite build behind a small server |
| `demo-shop` | 256 MiB, 0.5 CPU, `pids_limit: 128` | Express API + static SPA |
| `rabbitmq` (PRD-04+) | 512 MiB, 1 CPU, `pids_limit: 512` | quorum queues, low message volume |
| each `worker` | 1.5 GiB, 1.5 CPU, `pids_limit: 512` | one browser context at a time per slot; Chromium alone needs ~300–500 MiB under load (to be measured) |
| observability profile (PRD-12) | 1.5 GiB total: collector 256 MiB, Jaeger 512 MiB, Prometheus 384 MiB, Grafana 384 MiB | run only on demand (`make up PROFILE=obs`) |
| **Default worker count** | **2** (hard maximum 3) | PRD-00 requires ≤ 3; 2 × 1.5 GiB fits the VM budget with the core services |
| **Browser concurrency cap** (`global_max_sessions`) | **3** | matches PRD-04 Q-001 (cap 3); with 2 workers this means one worker may run 2 slots |
| Worker slots | 1 by default, 2 allowed only when `global_max_sessions` permits | keeps per-container memory predictable |

Budget check (default profile, PRD-03 shape): 512 + 768 + 256 + 256 + 2 × 1,536 = 4,864 MiB ≤ 8 GiB. From PRD-04 RabbitMQ is in the default profile (+512 MiB) = 5,376 MiB (CONFLICT_REGISTER N14). With `obs` (+1,536 MiB) = 6,912 MiB — still under budget, but `obs` and benchmark runs should not overlap (benchmarks must record the profile used).

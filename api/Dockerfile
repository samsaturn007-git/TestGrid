# syntax=docker/dockerfile:1
# Build context: the repository root (infra/compose/compose.yaml). The API needs the
# manifest JSON Schema at build time and the manifest plus spec files at runtime
# (PRD-02 FR-2, CONFLICT_REGISTER N7).
# Build with the official Maven image so nothing downloads the Maven distribution
# during the build. The wrapper's wget of apache-maven-3.9.16-bin.tar.gz from Maven
# Central failed repeatedly on GitHub runners (runs 44617903084, 44618887379), even
# with retries. Maven 3.9.16 matches .mvn/wrapper (docs/VERSIONS.md).
FROM maven:3.9.16-eclipse-temurin-21-noble AS build
WORKDIR /src/api
COPY api/pom.xml ./
# Dependencies: first from the seed (the `m2seed` build context: CI's cached ~/.m2/repository,
# an empty folder locally), offline; only what's missing comes from Maven Central. Central
# throttles busy GitHub runners with 429 (PR #16), so the network path tries four times, 30, 60
# and 90 s apart. Maven verifies checksums when it downloads; a seeded artifact was verified when
# CI's own Maven downloaded it, and the agent jar is checked against its pinned sha256 below.
# The seed's origin records (_remote.repositories) and failed-download markers are removed:
# otherwise Maven calls a seeded artifact "present, but unavailable" when the repository id it
# recorded differs, and goes back to the network (PR #16).
RUN --mount=type=bind,from=m2seed,target=/m2seed \
    --mount=type=cache,target=/root/.m2 \
    mkdir -p /root/.m2/repository && cp -a /m2seed/. /root/.m2/repository/ \
 && find /root/.m2/repository \( -name _remote.repositories -o -name '*.lastUpdated' \) -delete \
 && if mvn -o -B -q dependency:go-offline >/dev/null 2>&1; then echo "dependencies resolved offline (seed or build cache)"; \
    else for i in 1 2 3 4; do \
      mvn -B -q dependency:go-offline && break; \
      [ "$i" = 4 ] && exit 1; \
      echo "Maven Central unavailable (attempt $i of 4), retrying in $((i * 30)) s"; sleep $((i * 30)); \
    done; fi
COPY packages/contracts/schema /src/packages/contracts/schema
COPY api/src src
# Tests and Spotless run in `make test` / CI; the image build only packages the jar.
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -DskipTests package
# PRD-12 FR-5: the OpenTelemetry Java agent 2.34.0, through Maven like every other dependency (its
# resolver retries and checks Maven Central's sha1), then pinned by sha256: on GitHub runners a
# plain HTTP download of the jar returned other bytes (PR #16), and the pin refused them.
RUN --mount=type=cache,target=/root/.m2 \
    for i in 1 2 3 4; do \
      mvn -B -q dependency:copy -Dartifact=io.opentelemetry.javaagent:opentelemetry-javaagent:2.34.0 \
        -DoutputDirectory=/otel -Dmdep.stripVersion=true && break; \
      [ "$i" = 4 ] && exit 1; \
      echo "Maven Central unavailable (attempt $i of 4), retrying in $((i * 30)) s"; sleep $((i * 30)); \
    done \
 && echo "da44154cea128257779c8a782b9651fd7c0c6aa177cd3810f9a867ac8509555d  /otel/opentelemetry-javaagent.jar" \
    | sha256sum -c -

FROM eclipse-temurin:21.0.13_9-jre-noble
# PRD-12 T3: OS security updates published after the base image was built (Trivy; SECURITY.md).
RUN --mount=type=bind,source=scripts/upgrade-ubuntu.sh,target=/tmp/upgrade.sh sh /tmp/upgrade.sh
WORKDIR /app
# PRD-12 FR-5: the agent verified in the build stage (sha256 above). Always on the command line,
# but off unless OTEL_JAVAAGENT_ENABLED=true, which only the obs profile sets (OPERATIONS.md §3).
COPY --from=build --chmod=644 /otel/opentelemetry-javaagent.jar /app/opentelemetry-javaagent.jar
ENV OTEL_JAVAAGENT_ENABLED=false
COPY --from=build /src/api/target/api.jar app.jar
# Owned by root and only readable by the app user: the API hashes these, never writes them.
COPY worker/manifest /app/worker/manifest
COPY worker/suites /app/worker/suites
ENV TESTGRID_MANIFEST_ROOT=/app/worker
# PRD-06 artifact store (ADR-005): owned by the app user, so the named volume mounted here
# starts with that owner and the API can write artifacts without running as root.
RUN mkdir -p /var/lib/testgrid/artifacts && chown 1000:1000 /var/lib/testgrid/artifacts && chmod 0700 /var/lib/testgrid/artifacts
ENV TESTGRID_ARTIFACT_ROOT=/var/lib/testgrid/artifacts
# Non-root: the base image's existing unprivileged "ubuntu" user (uid 1000).
USER 1000:1000
EXPOSE 8080
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75", "-javaagent:/app/opentelemetry-javaagent.jar", "-jar", "/app/app.jar"]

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
# Dependency resolution still uses Maven Central (Maven's own HTTP client, which has
# its own retries); one bounded outer retry covers a longer outage.
RUN --mount=type=cache,target=/root/.m2 \
    mvn -B -q dependency:go-offline || { echo "dependency download failed, retrying in 20s"; sleep 20; mvn -B -q dependency:go-offline; }
COPY packages/contracts/schema /src/packages/contracts/schema
COPY api/src src
# Tests and Spotless run in `make test` / CI; the image build only packages the jar.
RUN --mount=type=cache,target=/root/.m2 mvn -B -q -DskipTests package

FROM eclipse-temurin:21.0.13_9-jre-noble
# PRD-12 T3: OS security updates published after the base image was built (Trivy; SECURITY.md).
RUN apt-get update && apt-get upgrade -y --no-install-recommends && rm -rf /var/lib/apt/lists/*
WORKDIR /app
# PRD-12 FR-5: the OpenTelemetry Java agent 2.34.0 from Maven Central, pinned by sha256 (its sha1
# 38e1d452… matched Maven Central's on 2026-12-10). Always on the command line, but off unless
# OTEL_JAVAAGENT_ENABLED=true, which only the obs profile sets (docs/OPERATIONS.md §3).
ADD --checksum=sha256:da44154cea128257779c8a782b9651fd7c0c6aa177cd3810f9a867ac8509555d --chmod=644 \
    https://repo.maven.apache.org/maven2/io/opentelemetry/javaagent/opentelemetry-javaagent/2.34.0/opentelemetry-javaagent-2.34.0.jar \
    /app/opentelemetry-javaagent.jar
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

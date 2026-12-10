#!/usr/bin/env bash
# PRD-12 (PR #16): fill the runner's Maven repository for the API image build, which reads it
# through the `m2seed` build context (TESTGRID_M2_SEED) instead of downloading from Maven Central,
# which throttles busy runners with 429. actions/setup-java's maven cache restores
# ~/.m2/repository first, so on a cache hit nothing is downloaded here either.
# Never fails the job: without a seed the image build downloads with retries, as before.
set -uo pipefail
cd "$(dirname "$0")/.."
MVN=(mvn)
command -v mvn >/dev/null || MVN=(./mvnw)
seed() {
  (cd api && "${MVN[@]}" -B -q dependency:go-offline) &&
    (cd api && "${MVN[@]}" -B -q dependency:get -Dtransitive=false \
      -Dartifact=io.opentelemetry.javaagent:opentelemetry-javaagent:2.34.0)
}
ok=false
for i in 1 2 3; do
  if seed; then ok=true; break; fi
  echo "seeding the Maven repository failed (attempt $i of 3); retrying in $((i * 20)) s"
  sleep $((i * 20))
done
if [ "$ok" = true ]; then
  echo "seeded $(du -sh "$HOME/.m2/repository" | cut -f1) of Maven artifacts for the image build"
else
  echo "::warning::could not seed the Maven repository; the API image build will download"
fi
echo "TESTGRID_M2_SEED=$HOME/.m2/repository" >>"${GITHUB_ENV:-/dev/null}"

#!/usr/bin/env bash
# PRD-12 FR-4 / SEC-003: secret, dependency and image scans, the same locally and in CI.
#   gitleaks    the whole git history (needs a full clone), with .gitleaksignore;
#   trivy fs    lockfiles (pnpm, npm, pip), Dockerfiles (misconfiguration) and secrets;
#   trivy image every image `make up` builds, plus worker-cloud, read from `docker save` tarballs
#               so no container ever gets the Docker socket. The API image scan is also the Maven
#               dependency audit: Trivy reads every jar inside app.jar (CONFLICT_REGISTER N66).
# HIGH and CRITICAL findings fail the scan unless .trivyignore.yaml excepts them with a statement
# and an expired_at date; SECURITY.md lists each exception and why. Expired exceptions fail again.
#
# Usage: scripts/security-scan.sh [all|secrets|fs|images]   (default all; images needs built images)
# Tools run from images pinned by digest (docs/VERSIONS.md); only Docker is needed.
set -euo pipefail
cd "$(dirname "$0")/.."

TRIVY_IMAGE=aquasec/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36
GITLEAKS_IMAGE=zricethezav/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f
IMAGES=(api web worker demo-shop worker-cloud)
WORK=${SCAN_DIR:-$PWD/.scan}
CACHE=${TRIVY_CACHE_DIR:-$WORK/trivy-cache}
what=${1:-all}
mkdir -p "$WORK/images" "$CACHE" "$WORK/reports"
fail=0

trivy() {
  docker run --rm -v "$CACHE":/root/.cache -v "$PWD":/src:ro -v "$WORK":/work "$TRIVY_IMAGE" "$@"
}

secrets() {
  echo "== gitleaks: git history"
  docker run --rm -v "$PWD":/repo:ro "$GITLEAKS_IMAGE" git --no-banner --redact \
    --gitleaks-ignore-path /repo/.gitleaksignore /repo || fail=1
}

fs() {
  echo "== trivy fs: lockfiles, Dockerfiles, secrets"
  # api/pom.xml is skipped: resolving it pulls every pom from Maven Central, which rate-limits
  # (429, Retry-After 1800 s on 2026-12-10). The jars are scanned in the API image instead.
  trivy fs --quiet --exit-code 1 --severity HIGH,CRITICAL --ignore-unfixed=false \
    --scanners vuln,misconfig,secret --ignorefile /src/.trivyignore.yaml \
    --skip-files /src/api/pom.xml --skip-dirs '/src/**/node_modules' --skip-dirs /src/node_modules \
    --skip-dirs /src/api/target --skip-dirs /src/.scan \
    --format table --table-mode detailed --output /work/reports/trivy-fs.txt /src || fail=1
  cat "$WORK/reports/trivy-fs.txt"
}

images() {
  for name in "${IMAGES[@]}"; do
    echo "== trivy image: testgrid/$name:dev"
    docker image inspect "testgrid/$name:dev" >/dev/null 2>&1 \
      || { echo "  testgrid/$name:dev is not built (make up; docker compose --profile cloud build worker-cloud)"; fail=1; continue; }
    docker save "testgrid/$name:dev" -o "$WORK/images/$name.tar"
    trivy image --quiet --exit-code 1 --severity HIGH,CRITICAL --scanners vuln \
      --ignorefile /src/.trivyignore.yaml --input "/work/images/$name.tar" \
      --format table --table-mode detailed --output "/work/reports/trivy-$name.txt" || fail=1
    cat "$WORK/reports/trivy-$name.txt"
    rm -f "$WORK/images/$name.tar"
  done
}

case "$what" in
  all) secrets; fs; images ;;
  secrets) secrets ;;
  fs) fs ;;
  images) images ;;
  *) echo "usage: $0 [all|secrets|fs|images]"; exit 2 ;;
esac

if [ "$fail" -eq 0 ]; then echo "security-scan OK"; else echo "security-scan FAILED"; fi
exit "$fail"

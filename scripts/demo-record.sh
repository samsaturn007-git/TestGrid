#!/usr/bin/env bash
# PRD-12 FR-8 / T6: records demo-data/*.json from a separate, fresh Compose project, so the demo
# never shows the dev database (load-test runs, drills) and the dev database is never touched.
#   1. stops the dev stack (`make down`: its volumes stay);
#   2. starts project testgrid-demo, from the images already built (`make up`), with its own new
#      volumes, the local profile and every engine;
#   3. runs scripts/record-demo-data.mjs against it;
#   4. removes testgrid-demo and only its own volumes, then starts the dev stack again.
set -euo pipefail
cd "$(dirname "$0")/.."
grep -qx 'TESTGRID_PROFILE=local' .env || { echo "needs TESTGRID_PROFILE=local in .env (fixture modes)"; exit 2; }
DEMO=(docker compose -p testgrid-demo -f infra/compose/compose.yaml --env-file .env)

cleanup() {
  echo "--- removing the testgrid-demo project and its own volumes"
  "${DEMO[@]}" down --volumes --remove-orphans >/dev/null 2>&1 || true
  echo "--- starting the dev stack again"
  make up >/dev/null || echo "make up failed: start the dev stack by hand"
}
trap cleanup EXIT

make down
TESTGRID_WORKER_ENGINES=chromium,firefox,webkit TESTGRID_OBS=false TESTGRID_OTLP_ENDPOINT='' \
  "${DEMO[@]}" up -d --wait --wait-timeout 240
node scripts/record-demo-data.mjs

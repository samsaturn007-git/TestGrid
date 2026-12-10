#!/usr/bin/env bash
# PRD-12 FR-7 / T5: the load baseline. Needs the local stack (`make up`) with TESTGRID_PROFILE=local.
#
#   1. records the machine, Docker VM, image and tool versions (env.json);
#   2. API create + list at a constant arrival rate (k6 api.js), rate limits off, noop workers;
#   3. orchestration throughput: a burst of runs against noop workers (k6 burst.js), measured from
#      the database: queue wait, claim → complete, queued → finished, and the makespan;
#   4. SSE fan-out: 100 subscribers on one live Chromium run (k6 sse.js), real worker;
#   5. restores the stack's normal settings.
#
# k6 runs from the image pinned in docs/VERSIONS.md, hardened, on the Compose `edge` network (no
# host port forwarding in the path). Raw k6 JSON (gzipped), summaries and SQL results go to OUT.
# Usage: bash load/run-baseline.sh [OUT]   (default bench/results/load-<UTC date>)
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/api-auth.sh
source scripts/lib/api-auth.sh

K6_IMAGE=grafana/k6:2.4.0@sha256:d41bb79cd8de5a7ad619b53570e3712633e8bff0937010a5c6c57a4747e7a276
COMPOSE=(docker compose -f infra/compose/compose.yaml --env-file .env)
OUT=${1:-bench/results/load-$(date -u +%Y-%m-%d)}
TAG=$(date -u +%Y%m%dT%H%M%S)
DURATION=${DURATION:-60s}
CREATE_RATE=${CREATE_RATE:-10}
LIST_RATE=${LIST_RATE:-40}
BURST_RUNS=${BURST_RUNS:-300}
CLIENTS=${CLIENTS:-100}
NOOP_WORKERS=${NOOP_WORKERS:-2}
NOOP_SLOTS=${NOOP_SLOTS:-2}
mkdir -p "$OUT"
OUT=$(cd "$OUT" && pwd)

grep -qx 'TESTGRID_PROFILE=local' .env || { echo "needs TESTGRID_PROFILE=local in .env (noop workers)"; exit 2; }
ADMIN=$(/usr/bin/grep -E '^TESTGRID_ADMIN_TOKEN=' .env | cut -d= -f2-)

sql() {
  "${COMPOSE[@]}" exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -v ON_ERROR_STOP=1 -c "$1"' sh "$1"
}

k6() {
  local name=$1 script=$2
  shift 2
  echo "--- k6 $name"
  docker run --rm --network testgrid_edge --read-only --cap-drop ALL \
    --security-opt no-new-privileges:true --memory 1g --pids-limit 256 \
    -v "$PWD/load/k6:/scripts:ro" -v "$OUT:/out" \
    -e TESTGRID_ADMIN_TOKEN="$ADMIN" -e RUN_TAG="$name-$TAG" "$@" \
    "$K6_IMAGE" run --quiet --no-color \
    --summary-export "/out/$name-summary.json" --out "json=/out/$name-raw.json" \
    "/scripts/$script" >"$OUT/$name-stdout.txt" 2>&1 || echo "k6 $name: thresholds failed (see $name-stdout.txt)"
  gzip -f "$OUT/$name-raw.json"
  tail -40 "$OUT/$name-stdout.txt"
}

restore() {
  echo "--- restoring the normal api and worker settings"
  TESTGRID_WORKER_TEST_MODE='' TESTGRID_WORKER_SLOTS=1 "${COMPOSE[@]}" up -d --wait --scale worker=1 api worker >/dev/null 2>&1 \
    || echo "restore failed: run make up"
}
trap restore EXIT

echo "--- environment"
python3 - "$OUT/env.json" "$K6_IMAGE" <<'PY'
import json, platform, subprocess, sys
def sh(*cmd):
    try:
        return subprocess.run(cmd, capture_output=True, text=True, timeout=30).stdout.strip()
    except Exception as e:  # noqa: BLE001
        return f"unavailable: {e.__class__.__name__}"
images = {}
for name in ["testgrid/api:dev", "testgrid/worker:dev", "postgres:18.7-bookworm", "rabbitmq:4.4.1-management"]:
    images[name] = sh("docker", "image", "inspect", name, "--format", "{{.Id}}")
env = {
    "date_utc": sh("date", "-u", "+%Y-%m-%dT%H:%M:%SZ"),
    "git_commit": sh("git", "rev-parse", "HEAD"),
    "git_dirty": bool(sh("git", "status", "--porcelain")),
    "host": {
        "model": sh("sysctl", "-n", "hw.model"),
        "cpu": sh("sysctl", "-n", "machdep.cpu.brand_string"),
        "cpus": sh("sysctl", "-n", "hw.ncpu"),
        "memory_bytes": sh("sysctl", "-n", "hw.memsize"),
        "os": platform.platform(),
    },
    "docker": json.loads(sh("docker", "info", "--format",
        '{"os":"{{.OperatingSystem}}","server":"{{.ServerVersion}}","cpus":{{.NCPU}},"memory_bytes":{{.MemTotal}},"arch":"{{.Architecture}}"}') or "{}"),
    "k6_image": sys.argv[2],
    "images": images,
    "compose_limits": "docs/OPERATIONS.md §1 (api 768 MiB / 1.5 CPU, postgres 512 MiB / 1 CPU, rabbitmq 512 MiB / 1 CPU, worker 1.5 GiB / 1.5 CPU each)",
    "profile": "default (obs off: the Java agent disabled, no collector)",
}
json.dump(env, open(sys.argv[1], "w"), indent=2)
print(json.dumps(env["host"]), json.dumps(env["docker"]))
PY

cap=$(sql "SELECT global_max_sessions FROM scheduler_settings")
echo "global_max_sessions=$cap; noop workers=$NOOP_WORKERS x slots=$NOOP_SLOTS"

echo "--- api: rate limits off, 150 streams, 45 s stream lifetime; workers: noop"
"${COMPOSE[@]}" --profile obs stop otel-collector jaeger prometheus grafana >/dev/null 2>&1 || true
TESTGRID_OBS=false TESTGRID_OTLP_ENDPOINT='' \
  TESTGRID_RATE_LIMIT_RUNS_PER_MINUTE=0 TESTGRID_RATE_LIMIT_QUARANTINES_PER_MINUTE=0 \
  TESTGRID_SSE_MAX_STREAMS=150 TESTGRID_SSE_TIMEOUT_MS=45000 \
  TESTGRID_WORKER_TEST_MODE=noop TESTGRID_WORKER_SLOTS=$NOOP_SLOTS \
  "${COMPOSE[@]}" up -d --wait --scale worker="$NOOP_WORKERS" api worker >/dev/null
sleep 5

k6 api api.js -e DURATION="$DURATION" -e CREATE_RATE="$CREATE_RATE" -e LIST_RATE="$LIST_RATE"
echo "--- waiting for the api runs to drain"
for _ in $(seq 1 120); do
  left=$(sql "SELECT count(*) FROM runs WHERE idempotency_key LIKE 'api-$TAG-%' AND finished_at IS NULL")
  [ "$left" = 0 ] && break
  sleep 2
done

k6 burst burst.js -e RUNS="$BURST_RUNS" -e VUS=10
echo "--- waiting for the burst to drain"
for _ in $(seq 1 300); do
  left=$(sql "SELECT count(*) FROM runs WHERE idempotency_key LIKE 'burst-$TAG-%' AND finished_at IS NULL")
  [ "$left" = 0 ] && break
  sleep 1
done
sql "
WITH r AS (SELECT * FROM runs WHERE idempotency_key LIKE 'burst-$TAG-%'),
     a AS (SELECT a.*, t.queued_at FROM attempts a JOIN run_targets t ON t.id = a.target_id
            WHERE t.run_id IN (SELECT id FROM r))
SELECT json_build_object(
  'runs', (SELECT count(*) FROM r),
  'finished', (SELECT count(*) FROM r WHERE finished_at IS NOT NULL),
  'statuses', (SELECT json_object_agg(status, n) FROM (SELECT status, count(*) n FROM r GROUP BY status) s),
  'attempts', (SELECT count(*) FROM a),
  'makespan_s', (SELECT round(extract(epoch FROM max(finished_at) - min(queued_at))::numeric, 3) FROM r),
  'throughput_runs_per_s', (SELECT round((count(*) / nullif(extract(epoch FROM max(finished_at) - min(queued_at)), 0))::numeric, 2) FROM r),
  'queue_wait_ms', (SELECT json_build_object('p50', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY ms)::numeric, 1),
                                              'p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY ms)::numeric, 1),
                                              'p99', round(percentile_cont(0.99) WITHIN GROUP (ORDER BY ms)::numeric, 1),
                                              'max', round(max(ms)::numeric, 1))
                    FROM (SELECT extract(epoch FROM claimed_at - queued_at) * 1000 ms FROM a WHERE attempt_no = 1) q),
  'claim_to_finish_ms', (SELECT json_build_object('p50', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY ms)::numeric, 1),
                                                   'p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY ms)::numeric, 1),
                                                   'p99', round(percentile_cont(0.99) WITHIN GROUP (ORDER BY ms)::numeric, 1),
                                                   'max', round(max(ms)::numeric, 1))
                         FROM (SELECT extract(epoch FROM finished_at - claimed_at) * 1000 ms FROM a) c),
  'queued_to_finished_ms', (SELECT json_build_object('p50', round(percentile_cont(0.5) WITHIN GROUP (ORDER BY ms)::numeric, 1),
                                                      'p95', round(percentile_cont(0.95) WITHIN GROUP (ORDER BY ms)::numeric, 1),
                                                      'p99', round(percentile_cont(0.99) WITHIN GROUP (ORDER BY ms)::numeric, 1),
                                                      'max', round(max(ms)::numeric, 1))
                            FROM (SELECT extract(epoch FROM finished_at - queued_at) * 1000 ms FROM r) f),
  'global_max_sessions', $cap, 'noop_workers', $NOOP_WORKERS, 'slots_per_worker', $NOOP_SLOTS)" \
  | python3 -m json.tool | tee "$OUT/burst-orchestration.json"

echo "--- SSE fan-out: real Chromium worker"
TESTGRID_OBS=false TESTGRID_OTLP_ENDPOINT='' \
  TESTGRID_SSE_MAX_STREAMS=150 TESTGRID_SSE_TIMEOUT_MS=45000 \
  TESTGRID_WORKER_TEST_MODE='' TESTGRID_WORKER_SLOTS=1 \
  "${COMPOSE[@]}" up -d --wait --scale worker=1 worker >/dev/null
k6 sse sse.js -e CLIENTS="$CLIENTS"
# Every subscriber must end on the same events (none missed the tail of the run).
python3 - "$OUT/sse-stdout.txt" <<'PY' | tee "$OUT/sse-consistency.txt"
import re, sys
lines = [l for l in open(sys.argv[1]) if "vu=" in l and "events=" in l]
tails = {re.search(r"last=([0-9,]*)", l).group(1) for l in lines}
counts = sorted(int(re.search(r"events=(\d+)", l).group(1)) for l in lines)
print(f"subscribers reporting: {len(lines)}; distinct event-id tails: {len(tails)} {sorted(tails)}")
print(f"events per subscriber: min {counts[0] if counts else '-'} max {counts[-1] if counts else '-'}")
PY
echo "load baseline written to $OUT"

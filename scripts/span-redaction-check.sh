#!/usr/bin/env bash
# PRD-12 FR-5 / SEC-002 for spans: no token, password, signing key, signed-link signature or
# authorization value in any span that reached Jaeger. Needs `make up PROFILE=obs`.
#
# It makes traffic that carries every secret it can: a run created with the admin token (the
# worker then uses its service token and a lease token), a dashboard call with the UI token through
# nginx, a call with a wrong bearer token, and a download through a signed artifact link (the
# signature is in the query string). Then it pulls every span of the last 15 minutes from Jaeger's
# API and searches all of it, attribute keys and values, for those values and for header attributes.
#
# Positive controls, so a pass means something: the run's own trace and the signed download's span
# must be in what was scanned.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/api-auth.sh
source scripts/lib/api-auth.sh
API=${API_URL:-http://127.0.0.1:8080}
WEB=${WEB_URL:-http://127.0.0.1:3000}
JAEGER=${JAEGER_URL:-http://127.0.0.1:16686}
PROJECT=00000000-0000-4000-8000-000000000001
work=$(mktemp -d "${TMPDIR:-/tmp}/tg-span-scan.XXXXXX")
trap 'rm -rf "$work"' EXIT

# Jaeger 2.23 answers searches only on its v3 API (OTLP JSON); the v1 search paths are 404.
curl -sf "$JAEGER/api/v3/services" >/dev/null || { echo "Jaeger is not reachable at $JAEGER (make up PROFILE=obs)"; exit 2; }

env_value() { /usr/bin/grep -E "^$1=" .env | head -1 | cut -d= -f2- || true; }

echo "--- making traffic"
run=$(curl -sf "${AUTH[@]}" -H 'Content-Type: application/json' -X POST "$API/api/v1/projects/$PROJECT/runs" \
  -d "{\"suiteKey\":\"checkout-smoke\",\"targets\":[{\"executor\":\"LOCAL\",\"engine\":\"chromium\"}],\"trigger\":\"MANUAL\",\"idempotencyKey\":\"span-scan-$(date +%s)\",\"fixture\":{\"mode\":\"PRODUCT_DEFECT\",\"seed\":7}}" |
  python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])')
echo "created run $run (PRODUCT_DEFECT, so it stores a screenshot)"
status=QUEUED
for _ in $(seq 1 90); do
  status=$(curl -sf "${AUTH[@]}" "$API/api/v1/runs/$run" | python3 -c 'import json,sys; print(json.load(sys.stdin)["status"])')
  case "$status" in PASSED | FAILED | TIMED_OUT | INFRA_ERROR | CANCELLED) break ;; esac
  sleep 2
done
echo "run finished: $status"
trace_id=$(docker compose -f infra/compose/compose.yaml --env-file .env exec -T postgres \
  sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "SELECT traceparent FROM runs WHERE id = '"'$run'"'"' | cut -d- -f2)
[ -n "$trace_id" ] || { echo "the run has no traceparent"; exit 1; }

artifact=$(curl -sf "${AUTH[@]}" "$API/api/v1/runs/$run/results" | python3 -c '
import json, re, sys
text = json.dumps(json.load(sys.stdin))
ids = re.findall(r"\"artifactId\": \"([0-9a-f-]{36})\"", text) or re.findall(r"\"id\": \"([0-9a-f-]{36})\"[^}]*\"kind\"", text)
print(ids[0] if ids else "")')
if [ -z "$artifact" ]; then
  artifact=$(docker compose -f infra/compose/compose.yaml --env-file .env exec -T postgres \
    sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -At -c "SELECT a.id FROM artifacts a JOIN attempts t ON t.id = a.attempt_id JOIN run_targets r ON r.id = t.target_id WHERE r.run_id = '"'$run'"' LIMIT 1"')
fi
[ -n "$artifact" ] || { echo "the run stored no artifact to download"; exit 1; }
link=$(curl -sf "${AUTH[@]}" -X POST "$API/api/v1/artifacts/$artifact/links" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("url") or d.get("href") or "")')
sig=$(printf '%s' "$link" | sed -nE 's/.*[?&]sig=([^&]+).*/\1/p')
[ -n "$sig" ] || { echo "no signature in the signed link"; exit 1; }
curl -sf -o /dev/null "$API${link#"$API"}" && echo "downloaded artifact $artifact through its signed link"
curl -sf -o /dev/null -H "Authorization: Bearer $(env_value TESTGRID_UI_TOKEN)" "$WEB/api/v1/runs?limit=1" && echo "dashboard call with the UI token through nginx"
fake="tg-span-scan-fake-bearer-$(openssl rand -hex 12)"
curl -s -o /dev/null -H "Authorization: Bearer $fake" "$API/api/v1/runs" && echo "call with a wrong bearer token (401)"

echo "--- collecting spans from Jaeger (last 15 minutes)"
sleep 6 # batch exporters flush every 1-2 s
since=$(python3 -c 'import datetime as d; print((d.datetime.now(d.UTC) - d.timedelta(minutes=15)).strftime("%Y-%m-%dT%H:%M:%SZ"))')
until=$(python3 -c 'import datetime as d; print((d.datetime.now(d.UTC) + d.timedelta(minutes=1)).strftime("%Y-%m-%dT%H:%M:%SZ"))')
for service in testgrid-api testgrid-worker testgrid-playwright; do
  curl -sf --get "$JAEGER/api/v3/traces" --data-urlencode "query.service_name=$service" \
    --data-urlencode "query.start_time_min=$since" --data-urlencode "query.start_time_max=$until" \
    --data-urlencode "query.search_depth=500" >"$work/$service.json"
done

SECRETS=$(printf '%s\n' \
  "$(env_value TESTGRID_ADMIN_TOKEN)" "$(env_value TESTGRID_UI_TOKEN)" "$(env_value TESTGRID_CI_TOKEN)" \
  "$(env_value TESTGRID_WORKER_TOKEN)" "$(env_value POSTGRES_PASSWORD)" "$(env_value RABBITMQ_PASSWORD)" \
  "$(env_value TESTGRID_ARTIFACT_LINK_KEY)" "$(env_value GRAFANA_ADMIN_PASSWORD)" "$fake" "$sig") \
TRACE_ID=$trace_id WORK=$work python3 - <<'PY'
import json, os, pathlib, sys

work = pathlib.Path(os.environ["WORK"])
secrets = [s for s in os.environ["SECRETS"].splitlines() if len(s) >= 8]
spans, traces = [], set()
for f in work.glob("*.json"):
    for resource in json.loads(f.read_text()).get("result", {}).get("resourceSpans", []):
        for scope in resource.get("scopeSpans", []):
            for span in scope.get("spans", []):
                traces.add(span["traceId"])
                spans.append(span)
blob = json.dumps(spans)
print(f"scanned {len(spans)} spans in {len(traces)} traces, {len(secrets)} secret values")

failures = []
if os.environ["TRACE_ID"] not in traces:
    failures.append("positive control: the run's trace is not in what was scanned")
else:
    print("  ok   positive control: the run's trace was scanned")
downloads = [s for s in spans if "/content" in s["name"]]
if not downloads:
    failures.append("positive control: no span for the signed artifact download")
else:
    print(f"  ok   positive control: the signed download's span was scanned ({downloads[0]['name']})")
for i, secret in enumerate(secrets):
    if secret in blob:
        failures.append(f"secret #{i + 1} (of the list in this script) appears in a span")
keys = {a["key"].lower() for s in spans for a in s.get("attributes", [])}
for bad in ("authorization", "cookie", "set-cookie", "lease"):
    hit = sorted(k for k in keys if bad in k)
    if hit:
        failures.append(f"attribute keys mention {bad}: {hit}")
if "bearer " in blob.lower():
    failures.append("a span holds a 'Bearer ' value")
for f in failures:
    print("  FAIL " + f)
if not failures:
    print("  ok   no token, password, signing key, link signature or auth header in any span")
sys.exit(1 if failures else 0)
PY
echo "span-redaction-check: PASS"

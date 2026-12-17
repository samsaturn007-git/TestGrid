#!/usr/bin/env bash
# PRD-14 AC-1 and AC-2 (VIS-001, VIS-003) against the running stack:
#   1. the visual-smoke suite on every engine the worker serves; any first capture is approved as
#      the baseline (with a reason, through the API, as the admin token);
#   2. REPEATS more runs of the unchanged shop: every comparison must be a MATCH;
#   3. the shop restarted with DEMO_SHOP_STYLE=regression (restyled buttons, as a bad deploy):
#      the product and checkout shots must be a DIFF with a diff image, the catalog still a MATCH.
# The shop is put back to the baseline style on exit, whatever happens. Exit 0 only if all hold.
set -euo pipefail
cd "$(dirname "$0")/.."
# shellcheck source=scripts/lib/api-auth.sh
source scripts/lib/api-auth.sh
COMPOSE=(docker compose -f infra/compose/compose.yaml --env-file .env)
API=${API_URL:-http://127.0.0.1:8080}
WEB=${WEB_URL:-http://127.0.0.1:3000}
PROJECT=00000000-0000-4000-8000-000000000001
REPEATS=${REPEATS:-5}
JSON=(-H 'content-type: application/json')

api() { curl "${AUTH[@]}" -fsS "$@"; }

shop_style() {
  echo "demo shop: DEMO_SHOP_STYLE=$1"
  DEMO_SHOP_STYLE=$1 "${COMPOSE[@]}" up -d --wait --no-deps demo-shop >/dev/null
}
trap 'shop_style baseline' EXIT

engines=$(api "$API/api/v1/workers" | jq -r '[.items[] | select(.state == "ACTIVE") | .engines[]] | unique | join(",")')
[ -n "$engines" ] || { echo "no ACTIVE worker"; exit 1; }
targets=$(jq -cn --arg e "$engines" '$e | split(",") | map({executor: "LOCAL", engine: .})')
echo "engines: $engines"

run_suite() { # prints the run id once the run is terminal
  local body run status
  body=$(jq -cn --argjson t "$targets" --arg k "visual-drill-$(date +%s)-$RANDOM" \
    '{suiteKey: "visual-smoke", targets: $t, trigger: "MANUAL", idempotencyKey: $k, fixture: {mode: "PASS", seed: 42}}')
  run=$(api -X POST "${JSON[@]}" -d "$body" "$API/api/v1/projects/$PROJECT/runs" | jq -r .id)
  for _ in $(seq 1 300); do
    status=$(api "$API/api/v1/runs/$run" | jq -r .status)
    case "$status" in PASSED | FAILED | TIMED_OUT | INFRA_ERROR | CANCELLED) break ;; esac
    sleep 1
  done
  [ "$status" = PASSED ] || { echo "run $run ended $status" >&2; exit 1; }
  echo "$run"
}

comparisons() { api "$API/api/v1/visual/comparisons?runId=$1&review=" ; }

table() { # one line per comparison of a run
  comparisons "$1" | jq -r '.items | sort_by(.key.engine, .key.caseKey)[] |
    "  \(.key.engine)\t\(.key.caseKey)\t\(.outcome)\t\(.diffPixels // "-") px\t\(.review)\t\(.id)"'
}

expected=$(( $(tr ',' '\n' <<<"$engines" | wc -l) * 3 ))

shop_style baseline
echo "[1/3] first run: approve any capture without a baseline"
first=$(run_suite)
table "$first"
n=$(comparisons "$first" | jq '.items | length')
[ "$n" -eq "$expected" ] || { echo "expected $expected comparisons, got $n"; exit 1; }
if comparisons "$first" | jq -e '.items[] | select(.outcome == "DIFF" or .outcome == "VERSION_MISMATCH")' >/dev/null; then
  echo "the unchanged shop differs from an earlier baseline: review it in the dashboard first"; exit 1
fi
for id in $(comparisons "$first" | jq -r '.items[] | select(.outcome == "NO_BASELINE") | .id'); do
  api -X POST "${JSON[@]}" -d '{"reason":"PRD-14 drill: first baseline of the unchanged demo shop"}' \
    "$API/api/v1/visual/comparisons/$id/approve" | jq -r '"  approved \(.key.engine) \(.key.caseKey) -> baseline \(.approvedBaselineId)"'
done

echo "[2/3] $REPEATS runs of the unchanged shop: every comparison must match (AC-1)"
for i in $(seq 1 "$REPEATS"); do
  run=$(run_suite)
  outcomes=$(comparisons "$run" | jq -r '[.items[].outcome] | group_by(.) | map("\(.[0])×\(length)") | join(" ")')
  echo "  run $i $run: $outcomes"
  comparisons "$run" | jq -e --argjson n "$expected" '(.items | length) == $n and all(.items[]; .outcome == "MATCH" and .diffPixels == 0)' >/dev/null \
    || { table "$run"; echo "run $i did not match"; exit 1; }
done

echo "[3/3] the shop restyled: the buttons must show up as a diff (AC-2, VIS-001)"
shop_style regression
changed=$(run_suite)
table "$changed"
comparisons "$changed" | jq -e '
  [.items[] | select(.key.caseKey != "visual-catalog")] as $buttons
  | [.items[] | select(.key.caseKey == "visual-catalog")] as $catalog
  | ($buttons | length) > 0 and all($buttons[]; .outcome == "DIFF" and .diffPixels > 0 and .images.diff)
    and all($catalog[]; .outcome == "MATCH")' >/dev/null || { echo "the restyle was not found as expected"; exit 1; }
id=$(comparisons "$changed" | jq -r '[.items[] | select(.key.caseKey == "visual-checkout")][0].id')
echo "PASS  baseline matched $REPEATS of $REPEATS runs; the restyle is a DIFF; review it at $WEB/visual/$id"

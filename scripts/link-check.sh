#!/usr/bin/env bash
# PRD-13 AC-2: every link in the reviewer docs resolves. lychee, pinned by digest (docs/VERSIONS.md),
# runs in a container with the repository mounted read-only.
#   bash scripts/link-check.sh            # local links only, no network: must be clean (the gate)
#   bash scripts/link-check.sh --online   # also external links; GitHub may answer 429 to bursts
# Checked: README.md, SECURITY.md, CONTRIBUTING.md and every Markdown file under docs/, except the
# chaos iteration logs (written by the runner, no links). Not checked: loopback URLs, the
# problem-type URIs (identifiers, not pages) and the private claude.ai design canvas (sign-in, and
# its #artboard anchors are drawn client-side).
set -euo pipefail
cd "$(dirname "$0")/.."
LYCHEE=lycheeverse/lychee@sha256:e2d19e57cf6ab037026f20b8e449a1f30d9d7f81eef4194763aab2eab20bd28d

mode=(--offline)
network=(--network none)
if [ "${1:-}" = "--online" ]; then
  mode=(--max-concurrency 4 --retry-wait-time 5 --max-retries 3 --accept '200..=299,429')
  network=()
fi

files=(README.md SECURITY.md CONTRIBUTING.md)
while IFS= read -r f; do files+=("$f"); done < <(
  find docs -name '*.md' -not -path 'docs/evidence/chaos/*/iterations/*' | sort
)

docker run --rm ${network[@]+"${network[@]}"} --read-only --cap-drop ALL --security-opt no-new-privileges \
  --user "$(id -u):$(id -g)" -v "$PWD:/input:ro" -w /input "$LYCHEE" \
  --no-progress --include-fragments --root-dir /input \
  --exclude '^https?://(127\.0\.0\.1|localhost)' \
  --exclude '^https://testgrid\.local/' \
  --exclude '^https://claude\.ai/artifact/' \
  "${mode[@]}" "${files[@]}"

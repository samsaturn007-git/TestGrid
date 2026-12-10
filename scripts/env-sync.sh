#!/usr/bin/env bash
# PRD-12: append to .env every key that .env.example has and .env lacks, with the example's fake
# value, so an existing checkout picks up new settings (the UI and admin tokens, Grafana's
# password) on its next `make up`. Existing values are never changed. Prints each key it adds.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env ] || exit 0
while IFS= read -r line; do
  case "$line" in
    [A-Z]*=*) ;;
    *) continue ;;
  esac
  key=${line%%=*}
  if ! /usr/bin/grep -q "^${key}=" .env; then
    printf '%s\n' "$line" >> .env
    echo "added ${key} to .env from .env.example"
  fi
done < .env.example

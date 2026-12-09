# shellcheck shell=bash
# PRD-12 FR-1: every /api/v1 call needs a bearer token. The local check scripts act as the operator,
# so they send the admin token: TESTGRID_ADMIN_TOKEN from the environment, else from .env. Source
# this from the repository root; it sets AUTH for curl: curl "${AUTH[@]}" ...
# The token goes in a header, never in a URL, and is never echoed.
if [ -z "${TESTGRID_ADMIN_TOKEN:-}" ] && [ -f .env ]; then
  TESTGRID_ADMIN_TOKEN=$(sed -n 's/^TESTGRID_ADMIN_TOKEN=//p' .env | tail -n 1)
fi
if [ -z "${TESTGRID_ADMIN_TOKEN:-}" ]; then
  echo "$(basename "$0"): set TESTGRID_ADMIN_TOKEN in .env (copy .env.example)" >&2
  exit 3
fi
AUTH=(-H "Authorization: Bearer ${TESTGRID_ADMIN_TOKEN}")

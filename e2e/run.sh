#!/bin/sh
# Runs the end-to-end test in Docker (app image, Postgres, browser) and cleans up afterwards.
#   sh e2e/run.sh                          every file
#   sh e2e/run.sh auth.e2e.ts              only these files (names or regular expressions)
#   sh e2e/run.sh -g "sign out"            any other Playwright option works too
# E2E_SLOW=1 multiplies every Playwright delay by 4 (slow or busy machine such as the VM); unset in CI.
# Files depend on each other's data in the order of their names: a lone file may need the ones before it.
set -eu
cd "$(dirname "$0")"
project="e2e-${GITHUB_RUN_ID:-$$}"
trap 'docker compose -p "$project" -f compose.yml down -v --remove-orphans >/dev/null 2>&1 || true' EXIT
docker compose -p "$project" -f compose.yml build
docker compose -p "$project" -f compose.yml run --rm -e E2E_SLOW="${E2E_SLOW-}" browser npx playwright test "$@"

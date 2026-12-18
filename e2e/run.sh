#!/bin/sh
# Runs the end-to-end test in Docker (app image, Postgres, browser) and cleans up afterwards.
# Cleanup removes the containers, volumes and the images built for this run (`--rmi local`); upstream images (postgres, dex base) stay.
#   sh e2e/run.sh                          every file
#   sh e2e/run.sh responsive.e2e.ts        only these files (names or regular expressions); auth.e2e.ts, which creates
#                                          the administrator, runs first without being named
#   sh e2e/run.sh -g "sign out"            any other Playwright option works too
# E2E_SLOW=1 multiplies every Playwright delay by 4 (slow or busy machine such as the VM); unset in CI.
# WEBKIT_SHOTS=1 prints the pictures of select-menu-webkit.e2e.ts as base64 lines (SHOT <name> <png>).
# Files depend on each other's data in the order of their names: a lone file may need the ones before it.
set -eu
cd "$(dirname "$0")"
# Files given without auth.e2e.ts: put it first. An option (-...) leaves the arguments as they are.
case " $* " in
  *" -"*|*auth.e2e*) ;;
  *) [ $# -eq 0 ] || set -- auth.e2e.ts "$@" ;;
esac
project="e2e-${GITHUB_RUN_ID:-$$}"
trap 'docker compose -p "$project" -f compose.yml down -v --rmi local --remove-orphans >/dev/null 2>&1 || true' EXIT
docker compose -p "$project" -f compose.yml build
docker compose -p "$project" -f compose.yml run --rm -e E2E_SLOW="${E2E_SLOW-}" -e WEBKIT_SHOTS="${WEBKIT_SHOTS-}" browser npx playwright test "$@"

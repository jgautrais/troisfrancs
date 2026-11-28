#!/bin/sh
# Runs the end-to-end test in Docker (app image, Postgres, browser) and cleans up afterwards.
set -eu
cd "$(dirname "$0")"
project="e2e-${GITHUB_RUN_ID:-$$}"
trap 'docker compose -p "$project" -f compose.yml down -v --remove-orphans >/dev/null 2>&1 || true' EXIT
docker compose -p "$project" -f compose.yml up --build --abort-on-container-exit --exit-code-from browser

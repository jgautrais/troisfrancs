#!/bin/sh
# Runs the tests of app/ against a throwaway Postgres, in Docker: no Bun needed on the host.
#   sh scripts/test.sh                         whole suite
#   sh scripts/test.sh src/server/foo.test.ts  arguments go to `bun test` (a file, -t "name"...)
#   sh scripts/test.sh --extra <dir>           tests of <dir> (relative to the repository root) instead
#                                              of those of app/; <dir> imports ../../src/server/* as
#                                              if it sat in app/<name>/server
# Environment: TEST_TIMEOUT (ms, default 30000); PERF (set by scripts/perf.sh) switches on the performance test;
# TEST_PG_ARGS (extra `postgres` server arguments, split on spaces) and TEST_PG_LOGS=1 (print the server log on
# exit) are for diagnosing a slow query.
# For a local checkout, not for CI: the sources are bind-mounted, so node_modules and the
# generated files of app/ are written by your own user, not by root. The Compose project, the
# network and the containers are named after the current directory (`tf-test-<directory>-<pid>`),
# so several worktrees can run at once; no port is published. Everything is removed on exit.
# The exit code is the one of `bun test`.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)

extra=""
if [ "${1-}" = "--extra" ]; then
  [ "$#" -ge 2 ] || { echo "test.sh: --extra needs a directory" >&2; exit 2; }
  extra=$2
  shift 2
  [ -d "$root/$extra" ] || { echo "test.sh: $extra is not a directory of the repository" >&2; exit 2; }
fi

# Images: the versions of the app Dockerfile and of the end-to-end stack, the single source of each.
bun_image=$(sed -n 's/^FROM .*\(oven\/bun:[^ ]*\) AS deps$/\1/p' "$root/app/Dockerfile" | head -n 1)
pg_image=$(grep -o 'image: postgres:[0-9][0-9.]*' "$root/e2e/compose.yml" | sed 's/^image: //' | head -n 1)
[ -n "$bun_image" ] && [ -n "$pg_image" ] || { echo "test.sh: cannot find the image versions" >&2; exit 2; }

name="tf-test-$(basename "$root" | tr 'A-Z' 'a-z' | tr -c 'a-z0-9\n' '-')-$$"
net=$name
pg=$name-pg
cleanup() {
  [ "${TEST_PG_LOGS-}" = 1 ] && docker logs "$pg" 2>&1 | sed -n '/plan:\|duration:/,$p' >&2
  docker rm -fv "$pg" >/dev/null 2>&1 || true
  docker network rm "$net" >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM

docker network create "$net" >/dev/null
# shellcheck disable=SC2086
docker run -d --name "$pg" --network "$net" -e POSTGRES_PASSWORD=postgres "$pg_image" -c fsync=off ${TEST_PG_ARGS-} >/dev/null
# Over TCP: while the image initialises it only listens on its socket.
until docker exec "$pg" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; do sleep 1; done

# HOME and the Bun cache sit in /tmp: the container user (yours) has no home there.
set +e
docker run --rm --name "$name-bun" --network "$net" --user "$(id -u):$(id -g)" \
  -e HOME=/tmp -e BUN_INSTALL_CACHE_DIR=/tmp/bun-cache \
  -e DATABASE_URL="postgres://postgres:postgres@$pg:5432/postgres" \
  -e TEST_TIMEOUT="${TEST_TIMEOUT:-30000}" -e PERF="${PERF-}" -e PERF_EXPLAIN="${PERF_EXPLAIN-}" -e EXTRA="$extra" \
  -v "$root/app:/src" -v "$root/${extra:-.}:/extra:ro" -w /src "$bun_image" sh -c '
    set -e
    bun install --frozen-lockfile
    if [ -n "$EXTRA" ]; then
      # Overlay: <dir>/../../src/server must resolve, so build the layout in /tmp.
      overlay=/tmp/overlay
      mkdir -p "$overlay/$(dirname "$EXTRA")"
      cp -R /extra "$overlay/$EXTRA"
      for f in src node_modules package.json bunfig.toml drizzle tsconfig.json; do ln -s "/src/$f" "$overlay/$f"; done
      cd "$overlay"
      [ "$#" -gt 0 ] || set -- "./$EXTRA/"
    fi
    exec bun test --timeout "$TEST_TIMEOUT" "$@"
  ' sh "$@"
status=$?
exit "$status"

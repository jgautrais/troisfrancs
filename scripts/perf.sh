#!/bin/sh
# Performance test of the operation queries (300,000 operations, budget per query: see
# app/src/server/perf/operations.perf.test.ts). Not part of `sh scripts/test.sh`, which skips it.
#   sh scripts/perf.sh                 generate the data, measure, print the table, fail over the budget (a line over its
#                                      budget is measured once more; the table shows both measures, the second decides)
#   PERF_EXPLAIN=1 sh scripts/perf.sh  also print the plan (EXPLAIN ANALYZE, BUFFERS) of every query over 50 ms
# Heavy (about 1 GB of RAM, a few minutes): on the shared VM, run it as
#   flock /tmp/troisfrancs-heavy.lock sh scripts/perf.sh
# Timings depend on the machine and its load: the table prints the load average next to the figures.
set -eu
dir=$(dirname "$0")
export PERF=1
export TEST_TIMEOUT="${TEST_TIMEOUT:-900000}"
if [ -n "${PERF_EXPLAIN-}" ]; then
  export TEST_PG_ARGS="-c session_preload_libraries=auto_explain"
  export TEST_PG_LOGS=1
fi
exec sh "$dir/test.sh" src/server/perf/operations.perf.test.ts

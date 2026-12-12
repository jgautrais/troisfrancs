#!/bin/sh
# Fast-forwards the integration branch onto a finished branch, after a safety check.
#   sh scripts/integrate.sh [--allow-shrink] <branch> <base>
#   sh scripts/integrate.sh t124-transfers milestone-transfers
# Refuses unless origin/<base> is an ancestor of origin/<branch> (rebase the branch first), and lists the
# files that the branch shrinks (deleted, or more lines removed than added) and that <base> changed since
# main: a bad rebase shows up there as earlier work removed. A listed file exits 1; read the diff, then
# pass --allow-shrink when the shrink is intended.
# Environment: REMOTE (default origin), MAIN (default main).
set -eu
# sort and comm must agree on the order: the byte order, whatever the locale of the caller.
export LC_ALL=C
allow=0
if [ "${1:-}" = "--allow-shrink" ]; then allow=1; shift; fi
[ "$#" -eq 2 ] || { echo "usage: integrate.sh [--allow-shrink] <branch> <base>" >&2; exit 2; }
branch=$1
base=$2
remote=${REMOTE:-origin}
main=${MAIN:-main}

git fetch -q "$remote"
git merge-base --is-ancestor "$remote/$base" "$remote/$branch" ||
  { echo "integrate: $remote/$base is not an ancestor of $remote/$branch: rebase $branch on $remote/$base" >&2; exit 1; }

since=$(git merge-base "$remote/$main" "$remote/$base")
git diff --no-renames --name-only "$since" "$remote/$base" | sort > "${TMPDIR:-/tmp}/integrate-base-$$"
trap 'rm -f "${TMPDIR:-/tmp}/integrate-base-$$"' EXIT
shrunk=$(git diff --no-renames --numstat "$remote/$base" "$remote/$branch" |
  awk -F '\t' '$1 != "-" && $2 > $1 { print $3 }' | sort | comm -12 - "${TMPDIR:-/tmp}/integrate-base-$$")

if [ -n "$shrunk" ] && [ "$allow" -eq 0 ]; then
  echo "integrate: $branch shrinks files that $base changed since $main:" >&2
  echo "$shrunk" | sed 's/^/  /' >&2
  echo "integrate: read 'git diff $remote/$base $remote/$branch -- <file>'; --allow-shrink when intended." >&2
  exit 1
fi
git push "$remote" "$remote/$branch:refs/heads/$base"

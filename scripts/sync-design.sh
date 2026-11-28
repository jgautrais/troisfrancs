#!/bin/sh
# Copy the design tokens and fonts (design/) into the app sources.
# The app image is built from the `app/` directory alone, so it cannot reach ../design:
# design/ stays the single source and app/src/web/design/ is a generated copy.
# `scripts/sync-design.sh --check` fails when the copy is out of date (run by the CI).
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
src="$root/design"
dst="$root/app/src/web/design"
files="tokens.css fonts.css fonts OFL.txt"

if [ "${1-}" = "--check" ]; then
  for f in $files; do
    if ! diff -r "$src/$f" "$dst/$f" >/dev/null 2>&1; then
      echo "design: app/src/web/design/$f differs from design/$f. Run scripts/sync-design.sh and commit." >&2
      exit 1
    fi
  done
  echo "design: app copy is in sync"
  exit 0
fi

rm -rf "$dst"
mkdir -p "$dst"
for f in $files; do cp -R "$src/$f" "$dst/$f"; done
echo "design: copied to app/src/web/design/"

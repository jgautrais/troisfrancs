#!/bin/sh
# Prepares the two files attached to a GitHub Release, the ones the quick start downloads:
# compose.yml (the example, pinned to the version) and env.example.
#   sh scripts/release-assets.sh X.Y.Z OUTPUT_DIR
set -eu
if [ $# -ne 2 ]; then
  echo "usage: $0 X.Y.Z OUTPUT_DIR" >&2
  exit 2
fi
version=$1
out=$2
case $version in
  '' | v* | *[!0-9A-Za-z.-]*)
    echo "not an image tag: '$version' (expected X.Y.Z, without the leading v)" >&2
    exit 2
    ;;
esac
examples=$(cd "$(dirname "$0")/../documentation/examples" && pwd)
mkdir -p "$out"
sed "s/__VERSION__/$version/g" "$examples/compose.yml" > "$out/compose.yml"
# A release asset cannot keep a name that starts with a dot, hence env.example.
cp "$examples/.env.example" "$out/env.example"
if grep -n '__VERSION__' "$out/compose.yml" "$out/env.example" >&2; then
  echo "__VERSION__ was not replaced everywhere" >&2
  exit 1
fi

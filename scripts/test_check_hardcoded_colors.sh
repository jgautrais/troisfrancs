#!/bin/sh
# Tests of check-hardcoded-colors.py on a temporary tree.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/app/src/web/design" "$tmp/app/src/web/pages" "$tmp/documentation/src/styles"
check() { python3 "$here/check-hardcoded-colors.py" "$tmp" 2>&1; }
fail() { echo "FAIL: $1" >&2; exit 1; }

printf '<p class="text-ink">a href="#configuration" &#8212;</p>\n.a { color: var(--ink); }\n' > "$tmp/app/src/web/pages/A.svelte"
printf ':root { --x: #ff0000; }\n' > "$tmp/app/src/web/design/tokens.css"
out=$(check) || fail "clean tree must pass: $out"

printf '<p style="color: #ff0000">x</p>\n' > "$tmp/app/src/web/pages/B.svelte"
out=$(check) && fail "hex in a .svelte must fail"
echo "$out" | grep -q "B.svelte:1: colour literal '#ff0000'" || fail "message must name the file, line and literal: $out"
rm "$tmp/app/src/web/pages/B.svelte"

printf 'a { color: rgb(0 0 0 / .5); }\n' > "$tmp/documentation/src/styles/t.css"
out=$(check) && fail "rgb() in docs css must fail"
echo "$out" | grep -q "documentation/src/styles/t.css:1: colour literal 'rgb('" || fail "rgb message: $out"

printf 'a { color: hsl(10 10%% 10%%); } /* design-allow-color: test */\n' > "$tmp/documentation/src/styles/t.css"
out=$(check) || fail "an allowed line must pass: $out"
echo "ok"

#!/bin/sh
# Tests of integrate.sh on temporary repositories (a bare "origin" on disk, no network).
set -eu
here=$(cd "$(dirname "$0")" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fail() { echo "FAIL: $1" >&2; exit 1; }
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t

git init -q --bare -b main "$tmp/origin.git"
git clone -q "$tmp/origin.git" "$tmp/w" 2>/dev/null
cd "$tmp/w"
git switch -q -c main
printf 'm\n' > m.txt
git add . && git commit -q -m init && git push -q origin main
git push -q origin main:milestone-x
# an earlier branch adds a.txt (3 lines) on the milestone
git switch -q -c t1 && printf '1\n2\n3\n' > a.txt && git add . && git commit -q -m a
git push -q origin t1 && git push -q origin t1:milestone-x
integrate() { sh "$here/integrate.sh" "$@" 2>&1; }

# a branch that grows a.txt and adds b.txt passes and moves the milestone
git switch -q -c t2 && printf '1\n2\n3\n4\n' > a.txt && printf 'b\n' > b.txt && git add . && git commit -q -m b
git push -q origin t2
out=$(integrate t2 milestone-x) || fail "clean branch must pass: $out"
[ "$(git rev-parse origin/t2)" = "$(git --git-dir="$tmp/origin.git" rev-parse milestone-x)" ] || fail "milestone must point at t2"

# a branch that deletes a file of an earlier branch is refused, and passes with --allow-shrink
git switch -q -c t3 && git rm -q a.txt && printf 'c\n' > c.txt && git add . && git commit -q -m c
git push -q origin t3
out=$(integrate t3 milestone-x) && fail "a deleted earlier file must fail"
echo "$out" | grep -q "a.txt" || fail "message must name a.txt: $out"
[ "$(git --git-dir="$tmp/origin.git" rev-parse milestone-x)" = "$(git rev-parse origin/t2)" ] || fail "a refused branch must not move the milestone"
out=$(integrate --allow-shrink t3 milestone-x) || fail "--allow-shrink must pass: $out"

# a net-negative edit of an earlier file is refused too
git switch -q -c t4 origin/milestone-x && printf '1\n' > a.txt && printf 'd\n' > d.txt && git rm -q -f c.txt && git add . && git commit -q -m d
git push -q origin t4
out=$(integrate t4 milestone-x) && fail "a shrunk earlier file must fail"

# a branch not rebased on the milestone is refused
git switch -q -c t5 origin/main && printf 'e\n' > e.txt && git add . && git commit -q -m e
git push -q origin t5
out=$(integrate --allow-shrink t5 milestone-x) && fail "a branch not on top of the milestone must fail"
echo "$out" | grep -q "not an ancestor" || fail "ancestor message: $out"

# the result must not depend on the locale: a shim sort reverses the order unless LC_ALL=C (as a locale
# collating differently would), and the shrunk file a-b.txt must still be found in the intersection
real_sort=$(command -v sort)
shim="$tmp/shim"
mkdir "$shim"
cat > "$shim/sort" <<EOF
#!/bin/sh
if [ "\${LC_ALL:-}" = C ]; then exec "$real_sort" "\$@"; fi
exec "$real_sort" -r "\$@"
EOF
chmod +x "$shim/sort"
git switch -q -c l1 origin/main && printf 'B\n' > B.txt && printf 'a\n' > a.txt && printf '1\n2\n' > a-b.txt && git add . && git commit -q -m l1
git push -q origin l1 && git push -q origin l1:milestone-loc
git switch -q -c l2 origin/milestone-loc && printf 'B\nB2\n' > B.txt && printf 'a\na2\n' > a.txt && printf '1\n' > a-b.txt && git add . && git commit -q -m l2
git push -q origin l2
out=$(PATH="$shim:$PATH" LC_ALL=en_US.UTF-8 sh "$here/integrate.sh" l2 milestone-loc 2>&1) && fail "a shrunk file must fail under a reversed locale: $out"
echo "$out" | grep -q "a-b.txt" || fail "message must name a-b.txt under a reversed locale: $out"
[ "$(git --git-dir="$tmp/origin.git" rev-parse milestone-loc)" = "$(git rev-parse origin/l1)" ] || fail "a refused branch must not move the milestone"
echo "ok"

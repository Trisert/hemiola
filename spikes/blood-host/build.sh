#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
ps=${1:?pass the upstream psychoscript checkout}
deps=${2:?pass a Blood git repository containing v0.0.23}
stage=${3:?pass a new output directory}
pin=aebf7d674d4c1467d543d125d1b00e3827797ac8
audio=f3fc22cb0beab5bef698feaf274a7d472deb61af
[[ $(blood --version) == "blood 0.0.23 "* ]]
grep -q "$audio" "$root/engine/package.lock"
mkdir "$stage"
git -C "$ps" archive "$pin:blood" psychoscript | tar xf - -C "$stage"
git -C "$deps" archive "$audio" pkg/audio pkg/regex pkg/verify pkg/mcp pkg/jsonrpc | tar xf - -C "$stage"
mkdir "$stage/host"
# Native calls inside this executable need plain functions, not C ABI roots.
for src in "$root/engine/"*.blood; do
    [[ ${src##*/} == package.blood ]] && continue
    sed '/^@export(/d' "$src" > "$stage/host/${src##*/}"
done
cp "$root/spikes/blood-host/"*.blood "$stage/host/"
cd "$stage"
echo 'Workspace { members: ["psychoscript", "psychoscript/host", "host", "pkg/*", "pkg/mcp/stdio"] }' > workspace.blood
for guest in daw strudel; do
    sed 's/for (i = 1, j = 1;i < descriptions.length;/i = 1; for (j = 1;i < descriptions.length;/' \
        "$root/rust/guest/$guest-guest.js" > "$guest.js"
done
printf '\nconst __sb_builtinArc = Pattern.prototype.queryArc;\n' >> strudel.js
cat "$root/shared/daw.js" >> daw.js
echo 'const daw = createDaw();' >> daw.js
cp "$root/shared/daw.js" daw-only.js
printf '\nconst daw = createDaw();\n' >> daw-only.js
cp "$root/rust/src/converter.js" .
blood load --stage-only .
blood check
blood build probe.main -o hem-blood

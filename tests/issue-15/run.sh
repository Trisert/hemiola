#!/usr/bin/env bash
# Issue #15: build and compare the minimal synthetic Blood DSP probe across two
# isolated compilers (BLOOD_A and BLOOD_B).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

BLOOD_A="${BLOOD_A:-}"
BLOOD_B="${BLOOD_B:-}"
BLOOD_BUILD_MODE="${BLOOD_BUILD_MODE:---release}"

if [[ -z "$BLOOD_A" || -z "$BLOOD_B" ]]; then
    echo "usage: BLOOD_A=/path/to/blood BLOOD_B=/path/to/blood $0 [compare.mjs flags...]" >&2
    exit 2
fi

if [[ ! -x "$BLOOD_A" ]]; then
    echo "error: BLOOD_A is not executable: $BLOOD_A" >&2
    exit 2
fi
if [[ ! -x "$BLOOD_B" ]]; then
    echo "error: BLOOD_B is not executable: $BLOOD_B" >&2
    exit 2
fi
if ! command -v bun >/dev/null 2>&1; then
    echo "error: bun not found on PATH" >&2
    exit 2
fi

BASE_TMP="${TMPDIR:-/tmp}"
mkdir -p "$BASE_TMP"
WORK="$(mktemp -d "$BASE_TMP/blood15.XXXXXX")"
if [[ "${KEEP_TMP:-0}" != "1" ]]; then
    trap 'rm -rf "$WORK"' EXIT
else
    echo "Probe files: $WORK" >&2
fi

build_and_run() {
    local label="$1"
    local compiler="$2"
    local slot="$WORK/$label"
    mkdir -p "$slot/src" "$slot/db" "$slot/tmp" "$slot/cache"
    cp "$SCRIPT_DIR/package.blood" "$SCRIPT_DIR/probe.blood" "$slot/src/"

    local version
    version="$("$compiler" --version 2>&1 | head -n 1 || echo "unknown")"

    (
        cd "$slot/src"
        export TMPDIR="$slot/tmp"
        export XDG_CACHE_HOME="$slot/cache"
        "$compiler" --no-color --db "$slot/db" build "$BLOOD_BUILD_MODE" -o "$slot/dsp_probe" >/dev/null
    )
    "$slot/dsp_probe" "$slot/out.f32"
    printf '%s\n' "$version" >"$slot/version.txt"
}

build_and_run "a" "$BLOOD_A"
build_and_run "b" "$BLOOD_B"

VER_A="$(cat "$WORK/a/version.txt")"
VER_B="$(cat "$WORK/b/version.txt")"

bun "$SCRIPT_DIR/compare.mjs" \
    "$WORK/a/out.f32" \
    "$WORK/b/out.f32" \
    --label-a "BLOOD_A" \
    --label-b "BLOOD_B" \
    --version-a "$VER_A" \
    --version-b "$VER_B" \
    "$@"

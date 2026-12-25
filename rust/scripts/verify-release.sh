#!/usr/bin/env bash
set -euo pipefail

if [[ $# != 1 ]]; then
  echo "usage: $0 RELEASE_ARCHIVE.tar.gz" >&2
  exit 2
fi

archive=$(realpath "$1")
tmp=$(mktemp -d "${TMPDIR:-/tmp}/hemiola-release-check.XXXXXX")
trap 'rm -rf "$tmp"' EXIT

tar -xzf "$archive" -C "$tmp"
asset=$(find "$tmp" -mindepth 1 -maxdepth 1 -type d -name 'hemiola-*' -print -quit)
[[ -n "$asset" ]] || { echo "release archive contains no hemiola-* directory" >&2; exit 1; }
[[ -x "$asset/rust/target/release/hem" ]] || { echo "release archive is missing hem" >&2; exit 1; }
[[ -f "$asset/rust/target/engine-native/libhem_engine.so" || \
   -f "$asset/rust/target/engine-native/libhem_engine.dylib" ]] || {
  echo "release archive is missing the native engine cdylib" >&2
  exit 1
}

# Run from a directory unrelated to the checkout. The event command parses the
# fixture without rendering audio, while process startup validates dynamic FFI
# library resolution from the packaged relative layout.
cd "$tmp"
hem="$asset/rust/target/release/hem"
"$hem" events "$asset/runtime/examples/demo-song.js" --format summary

if [[ "$(uname -s)" == Linux ]]; then
  ldd "$hem" | grep -F 'libhem_engine' >/dev/null
fi

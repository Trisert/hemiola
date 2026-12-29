#!/usr/bin/env bash
# Linux. Run from the repository root with the pinned Rust compiler and Node.
set -euo pipefail
dir=${TMPDIR:?use a private directory}
host=${1:?path to hem-blood}
here=spikes/blood-host
export CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-"$dir/target"}
cargo build --locked --release --lib --manifest-path rust/Cargo.toml
d="$CARGO_TARGET_DIR/release/deps"
export LD_LIBRARY_PATH="$PWD/rust/target/engine-native"
rustc -O --edition 2024 -L dependency="$d" -L native="$LD_LIBRARY_PATH" \
  --extern hemiola="$(ls "$d"/libhemiola-*.rlib)" \
  --extern blake3="$(ls "$d"/libblake3-*.rlib)" \
  "$here/bench.rs" -o "$dir/rust-bench"
cc -O2 -Wall -Wextra -Werror "$here/measure.c" -o "$dir/measure"
if [[ ${2:-} == matched ]]; then
  rustc -O --edition 2024 -L dependency="$d" -L native="$LD_LIBRARY_PATH" \
    --extern hemiola="$(ls "$d"/libhemiola-*.rlib)" \
    --extern psychoscript="$(ls "$d"/libpsychoscript-*.rlib)" \
    "$here/matched.rs" -o "$dir/matched"
  exec node "$here/matched.mjs" "$dir/measure" "$dir/matched" "$(dirname "$host")"
fi
node "$here/bench.mjs" "$dir/measure" "$dir/rust-bench" "$host"

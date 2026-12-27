# Issue #27: Render Diagnostics

This standalone Bun (`.mjs`) test verifies compact, additive render diagnostics returned by `session.render` and MCP `song_render`.

## What Changed

- `rust/src/sessions.rs`: Adds `Store::render_stem_with_diagnostics(..., include_diagnostics: bool)` (keeping `render` and `render_stem` public signatures unchanged and defaulting to `true`). Separates `prepareMs`, `renderMs` (engine call wall time), `dspMs` (Blood FFI time), `writeMs` (atomic WAV write), `totalMs`, `packedBytes`, and `cache` metrics (`pcm`, `pcmStored`, `pcmBytes`, `pcmStoreBytes`, `pcmEvicted`, `premaster`, and active `planesReused` / `planesBuilt` / `decodedHits` / `sampleResidentBytes`, plus `spectral` when spectral activity is nonzero). No full source text or new paths are included.
- `rust/src/daemon.rs`: Accepts an optional boolean `diagnostics` parameter on `session.render` (omitted/`null` defaults to `true`; `false` omits `renderDiagnostics`; non-booleans return an error). Preserves all existing protocol fields including `sampleCache`.

## Running

Build `hem` first (this task does not run builds), then execute with Bun against an isolated temporary directory:

```sh
export HEMIOLA_ROOT="$PWD"
export TMPDIR="$(mktemp -d "$HOME/.cache/hem27.XXXXXXXX")"
export HEM_BIN="$PWD/rust/target/release/hem"
bun tests/issue-27/render-diagnostics.mjs
```

Also run the Rust unit tests after compiling:

```sh
cargo test --manifest-path rust/Cargo.toml --release --locked --lib -- --test-threads=1 render_diagnostics
```

## Notes

- Because `rust/src/mcp.rs` is outside this task's scope and `song_render` has `additionalProperties: false`, diagnostics are additive by default on `session.render` so legacy MCP `song_render` callers receive them without schema changes. Direct `session.render` callers may pass `"diagnostics": false` to omit `renderDiagnostics`.
- For v2 renders exceeding the engine's premaster cache frame cap (`16_777_216` samples), `cache.premaster` reports `"miss"` rather than `"skipped"` (matching top-level `premasterReused`).

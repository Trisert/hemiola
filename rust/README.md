# Hemiola Rust host (native port)

Native Rust port of the Hemiola host, following Baku's architecture: **Rust binary + embedded `psychoscript` crate + Blood native engine**.

## What is ported (slice 1)

`hem-rs` currently implements:

- `hem-rs doctor` — compiles and renders the demo song in-process
- `hem-rs events <song.js> [--format summary|json]` — runs the PsychoScript + Strudel song script in the Rust PsychoScript VM (`psychoscript = "=0.10.3"`, `compiler` feature, same crate family as Baku) and returns the Song JSON
- `hem-rs render <song.js> [-o out.wav] [--json song.json] [--quiet]` — renders through the **native Blood engine cdylib** (`blood build engine.main --emit cdylib`, pkg/audio voices at 48 kHz) and writes 16-bit mono WAV + stats

No Node/Bun is needed at runtime: the Strudel guest bundle is embedded (`guest/strudel-guest.js`), the converter is embedded (`src/converter.js`), and `build.rs` builds and links `libhem_engine.so` from `../engine` with Blood.

## Build

Needs Rust 1.99.1 (`rust-toolchain.toml`), Blood 0.0.19+ on PATH and the locked Blood `audio` package (`blood pkg fetch` in `../engine`, done automatically by `build.rs`).

```sh
cd rust
cargo build --release
./target/release/hem-rs doctor
./target/release/hem-rs events ../runtime/examples/demo-song.js --format summary
./target/release/hem-rs render ../runtime/examples/demo-song.js -o ../out/demo-rs.wav
```

Regenerate the Rust guest bundle after changing the Strudel runtime (`runtime/src/guest-entry.js` / vendored Strudel):

```sh
cd runtime && node scripts/build-guest.mjs && cd ..
node rust/scripts/build-guest.mjs
```

`src/converter.js` is the guest-side hap→event converter (kept in sync with the `CONVERTER` string in `runtime/src/run.js`; note it is raw JS, not inside a template literal).

## Why this shape

- **PsychoScript**: the Rust crate is the same engine Baku embeds; it has no `globalObject` option, so `rust/guest/strudel-guest.js` prepends a guest `globalThis = {}` plus in-guest `performance`/`console` stubs and destructures all 883 Strudel exports into top-level bindings instead of relying on host globals.
- **Engine**: Blood exports `render_events` with the C ABI `(events ptr, len, out ptr, len, sampleRate)`; Rust calls it directly via `extern "C"` (no wasmtime/wasm layer on native).
- **Parity verified**: demo Song JSON is byte-for-byte equal to the Node runtime output (124 events, 4 tracks); native vs wasm PCM differs by at most 1 LSB on 98 of 384000 samples (floating-point libm vs wasm math), same peak 0.9307 / RMS 0.223.

## Next slices

- Move `guide`/`describe`, `scaffold`, `analyze`, `serve` (or static file serving) to Rust.
- Daemon (Unix socket NDJSON RPC), sessions, snapshots/rollback, PCM cache in Rust.
- MCP stdio server in Rust (`hemiola_guide`, `song_*` tools).
- Optional: replace the engine cdylib with a static link / direct Rust embedding once Blood exposes a staticlib path that links cleanly.

# Hemiola native Rust host

Native Rust implementation of the Hemiola host, following Baku's architecture: **Rust binary + embedded `psychoscript` crate + Blood native engine**. No Node/Bun is required at runtime.

## Commands (parity with the Node host)

`hem` (built from `rust/`) implements the full host surface, with the same binary name, commands and JSON shapes as the Node host (`bin/hem.mjs`):

- `hem doctor` — compiles and renders the demo song in-process
- `hem events <song.js> [--format summary|json]`
- `hem plan <song.js>` / `hem check <song.js>` — ProjectIR v1 v2 headless projects (plan summary / JSON validation)
- v2 projects (`// @hemiola 2` or `daw.project(...)`): clean namespace (`daw`, `strudel`, `music`), channels/patterns/playlist/automation; rendered via native stereo HMP2, with `--stem N` and `--strict` (`docs/PROJECT_IR_V1.md`, `docs/ENGINE_V2.md`)
- `hem render <song.js> [-o out.wav] [--json song.json] [--quiet]`
- `hem analyze <file.wav>`
- `hem scaffold <out.js>`
- `hem guide [topic]` / `hem describe <command|topic>`
- `hem serve [port]` — static HTTP workspace (same routes as `scripts/serve.mjs`)
- `hem daemon start|stop|status` (hidden `daemon serve --sock PATH` used for auto-spawn)
- `hem session list|status|source|reset|events|script|render|snapshot save|list|restore [--name N]` — warm Unix-socket daemon with snapshots, rollback-on-failure and PCM cache
- `hem mcp` — stdio MCP server (`hemiola_guide`, `session_list`, `song_status`, `song_source`, `song_reset`, `song_script`, `song_events`, `song_render`, `song_snapshot_save/list/restore`)

## Build

Needs Rust 1.99.1 (`rust-toolchain.toml`, also at repo root), Blood **0.0.22** on PATH and the locked Blood `audio` package. `build.rs` fetches the exact lockfile entry, then builds with Blood's `--frozen` mode; fetch or build errors are fatal. Cargo rebuilds the cdylib when `engine/package.lock`, any local or fetched `.blood` source, the Blood executable, or `PATH` changes. Use a clean build directory when changing the compiler in place.

```sh
cd rust
cargo build --release
./target/release/hem doctor
./target/release/hem events ../runtime/examples/demo-song.js --format summary
./target/release/hem render ../runtime/examples/demo-song.js -o ../out/demo-rs.wav
./target/release/hem serve 8140
# only one `hem` is visible on PATH at a time; use rust/target/release/hem or symlink it
# to ~/.local/bin/hem if you prefer the native host over the Node CLI.
```

The release workflow pins Rust 1.99.1 and Blood 0.0.22 and runs each packaged
archive's smoke tests after extracting it outside the checkout. The package
includes the matching native `libhem_engine` cdylib alongside the host binary.

Regenerate generated Rust pieces after changing guides/runtime:

```sh
# guide.rs from lib/guide.mjs
node rust/scripts/gen-guide.mjs

# guest/strudel-guest.js from runtime/build/strudel-guest.js
cd runtime && node scripts/build-guest.mjs && cd ..
node rust/scripts/build-guest.mjs
```

`src/converter.js` is generated from `shared/converter.js` (`node scripts/build-converter.mjs`), the single source also used by `runtime/src/run.js` via `runtime/src/converter-source.js`. It applies deterministic per-track groove options (`swing`, `humanize`, `humanizeGain`) and FX fields before producing Song JSON.

## Architecture

- **PsychoScript**: `psychoscript = "=0.10.3"` crate (`compiler` feature), same engine family Baku embeds. The Rust engine has no `globalObject` option, so `rust/guest/strudel-guest.js` prepends a guest `globalThis = {}` plus in-guest `performance`/`console` stubs and destructures all 883 Strudel exports into top-level bindings.
- **Engine**: `build.rs` compiles `../engine` to a native cdylib (`libhem_engine.so`, pkg/audio voices at 48 kHz) and Rust calls `render_events` directly via `extern "C"` — no wasm runtime. Event records are 64 bytes (timing/freq/gain/timbre + FM ADSR + per-event 2-pole low-pass cutoff + 4-tap feedback echo). Both native and wasm builds apply a 10 ms fade-out at the end so release tails cut by `durationSec` end at zero.
- **Workspace**: `serve` exposes `/songs/<name>` from the repo `songs/` folder; open `http://127.0.0.1:8140/?song=songs/<name>.js` to load a saved track (default loads the demo).
- **ProjectIR v1**: `src/ir.rs` validates the IR with precise paths; `src/bridge.rs` expands validated IR to legacy events; `shared/daw.js` is the guest-side DSL; `guest/daw-guest.js` exposes only `strudel`/`music` (no Strudel globals).
- **Daemon**: `src/daemon.rs` Unix-socket NDJSON RPC (`$SB_DAEMON_SOCK` or `$TMPDIR/hemiola-<uid>.sock`, 0600) + auto-spawn serialized by `<socket>.lock`; `src/sessions.rs` holds sessions/snapshots/PCM cache with sha256 `sourceHash` and user-relative error locations (`{line,column}`); `src/mcp.rs` speaks MCP stdio over that RPC; `src/serve.rs` is a small std-only HTTP server for the browser workspace.
- **Parity**: demo Song JSON is byte-for-byte equal to the Node runtime (124 events, 4 tracks); native vs wasm PCM differs by at most 1 LSB on 98 of 384000 samples; CLI JSON shapes (doctor, daemon start/stop, session errors/sourceHash, render paths) and guide text match the Node host (`tests/rust-host.mjs` enforces guide equality).

## Tests

```sh
cd rust && cargo test --lib          # unit tests (guide/analyze/song/ir/bridge/sessions/daemon/mcp/serve)
cd .. && node tests/rust-host.mjs    # full parity E2E: compile/render/doctor, guide/analyze/scaffold,
                                     # daemon sessions/snapshots/rollback/cache, MCP, static HTTP serve
```

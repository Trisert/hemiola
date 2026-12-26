# Issue #30 Regression Harness

Versioned end-to-end verification covering legacy v1 scripts, both HMP2 binary layouts (`version = 1` and `version = 2`), native stereo output, and the browser mono preview bridge using synthetic fixtures only.

## Layout

- `run.mjs` — Node ESM test runner (built-in Node APIs plus repo helpers `engine/host.mjs`, `lib/hmp2.mjs`, and `web/engine.js`).
- `expectations.json` — Versioned baseline for engine metadata, canonical event summaries, HMP2 binary layouts, native mono/stereo metrics and SHA-256 digests, and browser mono preview digests (`schemaVersion: 1`).
- `fixtures/v1-legacy.js` — Synthetic 2 s legacy v1 script exercising all four timbres (FM lead, pluck bass, kick, hat), swing/humanize/humanizeGain, ADSR, cutoff, and mono echo.
- `fixtures/v2-hmp2-v1.js` — Synthetic 1-bar (`2 s`) `// @hemiola 2` script targeting HMP2 layout v1 (no buses, no channel ADSR/echo, no delay cutoff), with stereo panning, all three sends, automation, and `master: { gainDb, ceilingDb, bypassComp, comp }`.
- `fixtures/v2-hmp2-v2.js` — Synthetic 2-bar (`4 s`) `// @hemiola 2` script targeting HMP2 layout v2 (nested stereo buses with cutoff/drive/compressor, channel ADSR and local echo, shared delay cutoff, stereo panning, and automation).

## Running

```sh
T="$(mktemp -d "$HOME/.cache/hem30.XXXXXXXX")"
mkdir -p "$T/samples"
HEMIOLA_ROOT="$PWD" \
TMPDIR="$T" \
SB_DAEMON_SOCK="$T/d.sock" \
HEMIOLA_SAMPLES="$T/samples" \
HEM_BIN=/home/hermes/hemiola/rust/target/release/hem \
~/.local/bin/node tests/issue-30/run.mjs
rm -rf "$T"
```

Flags:

- `--no-browser` — Skip the live headless Chromium check against `hem serve` (Node-side `web/engine.js` mono WASM preview checks still run).
- `--update-expectations` — Rewrite `expectations.json` after an intentional, reviewed engine change.

## Environment Overrides

- `HEM_BIN` — Path to the native `hem` binary (defaults to `$HEMIOLA_ROOT/rust/target/release/hem`, falling back to debug).
- `HEMIOLA_ROOT` — Hemiola checkout root containing `engine/engine.wasm`, `web/`, and `shared/`.
- `TMPDIR` — Base directory for isolated temp files, socket, sample root, and Chromium profile (defaults to `~/.cache`).

## What Is Verified

1. **Engine handshake**: `hem version` (`dspVersion`, `bloodVersion`, `hmp2: [1, 2]`, channel counts) and `hem doctor`.
2. **Legacy v1 script**: `hem check`, `hem plan` fallback, `hem events`, native mono `hem render`, `hem analyze`, `web/engine.js` mono WASM preview (`renderSong` + `encodeWav`), equality with `engine/host.mjs`, and `<= 1 LSB` parity between native mono and browser WASM mono PCM16.
3. **HMP2 v1 and v2 layouts**: strict `hem check`, `hem plan`, `hem events`, deterministic double `hem pack --strict`, `validateHmp2 === 0`, binary header/section inspection (magic, version, flags, exact byte length, sample rate, buses, extension offsets, bus parent order, shared delay cutoff), native stereo master and stem 0 `hem render`, `hem analyze`, `<= 1 LSB` native-vs-WASM HMP2 parity, stereo separation (`maxLrDiff > 0.05`), and browser mono preview over compiled event JSON.
4. **Live Chromium mono preview**: Launches `hem serve` on an ephemeral port with a private `SB_DAEMON_SOCK`, loads `v2-hmp2-v2.js` via `hem session script`, verifies `wasmReady`, `engineMode === 'wasm'`, `session.ir` projection, end fade, zero console errors, and exact PCM16 SHA-256 parity with the Node `web/engine.js` bridge.

## Observed Behavior and Limitations

- **Master flags (`shared/daw.js` vs prebuilt binary)**: `fixtures/v2-hmp2-v1.js` passes `master: { bypassComp: true, comp: { threshDb: -10, ratio: 4 } }`. Against the read-only prebuilt binary `/home/hermes/hemiola/rust/target/release/hem`, emitted header `flags = 3` (fade bit 0 = `1`, compressor bypass bit 1 = `1`) because that binary embeds local uncommitted `shared/daw.js` support for `master.bypassComp`. On base SHA `61b7b0d`, committed `shared/daw.js` does not yet forward `master.bypassComp`, `master.comp`, or `master.fade`. In both cases, `master.comp` is omitted and the packed FX header retains defaults (`compThresholdDb = -12`, `compRatio = 3`).
- **Browser mono preview scope**: The browser preview bridge (`web/engine.js` + `engine/engine.wasm` `render_events`) renders compiled events as mono PCM16. It does not process HMP2 stereo panning, nested buses, shared sends, or automation; native stereo rendering (`hem render`) is the source of truth for v2 audio.
- **No build/install**: This suite runs against an existing `hem` binary and committed `engine/engine.wasm`; it does not test rebuilding Rust or Blood artifacts.
- **No sampled/SF2/SFZ/HSP1/paged-plane fixtures**: Scope is limited to synthetic v1 scripts, HMP2 v1/v2 non-sampled layouts, and browser mono preview.
- **Platform determinism**: `expectations.json` stores exact SHA-256 digests recorded on Linux x86_64 with `HEM_BIN=/home/hermes/hemiola/rust/target/release/hem` (DSP `2.10.0`, Blood `0.0.23`). Minor float rounding across architectures or toolchains would require re-baselining after inspection.
- **Loudness and true peak**: `hem analyze` values are regression diagnostics and not independently certified meters.

# Issue #30 Regression Harness

Versioned end-to-end verification covering both HMP2 binary layouts (`version = 1`
and `version = 2`) and native stereo output using synthetic ProjectIR v2 fixtures
only.

## Layout

- `run.mjs` — Bun ESM test runner (Bun compatibility APIs plus repo helpers `engine/host.mjs` and `lib/hmp2.mjs`).
- `expectations.json` — Versioned baseline for engine metadata, canonical event summaries, HMP2 binary layouts, and native stereo metrics and SHA-256 digests (`schemaVersion: 1`).
- `fixtures/v2-hmp2-v1.js` — Synthetic 1-bar (`2 s`) `// @hemiola 2` script targeting HMP2 layout v1 (no buses, no channel ADSR/echo, no delay cutoff), with stereo panning, all three sends, automation, and `master: { gainDb, ceilingDb }`.
- `fixtures/v2-hmp2-v2.js` — Synthetic 2-bar (`4 s`) `// @hemiola 2` script targeting HMP2 layout v2 (nested stereo buses with cutoff/drive/compressor, channel ADSR and local echo, shared delay cutoff, stereo panning, and automation).

## Running

```sh
T="$(mktemp -d "$HOME/.cache/hem30.XXXXXXXX")"
mkdir -p "$T/samples"
HEMIOLA_ROOT="$PWD" \
TMPDIR="$T" \
SB_DAEMON_SOCK="$T/d.sock" \
HEMIOLA_SAMPLES="$T/samples" \
HEM_BIN="$PWD/rust/target/release/hem" \
HMP2_WASM="$PWD/engine/engine.wasm" \
bun tests/issue-30/run.mjs
rm -rf "$T"
```

Flags:

- `--update-expectations` — Rewrite `expectations.json` after an intentional, reviewed engine change.

## Environment Overrides

- `HEM_BIN` — Path to the native `hem` binary (defaults to `$HEMIOLA_ROOT/rust/target/release/hem`, falling back to debug).
- `HEMIOLA_ROOT` — Hemiola checkout root containing `engine/engine.wasm`, `shared/`, and `examples/`.
- `TMPDIR` — Base directory for isolated temp files, socket, and sample root (defaults to `~/.cache`).

## What Is Verified

1. **Engine handshake**: `hem version` (`dspVersion`, `bloodVersion`, `hmp2: [1, 2]`, channel counts) and `hem doctor`.
2. **HMP2 v1 and v2 layouts**: strict `hem check`, `hem plan`, `hem events`, deterministic double `hem pack --strict`, `validateHmp2 === 0`, binary header/section inspection (magic, version, flags, exact byte length, sample rate, buses, extension offsets, bus parent order, shared delay cutoff), native stereo master and stem 0 `hem render`, `hem analyze`, `<= 1 LSB` native-vs-WASM HMP2 parity, and stereo separation (`maxLrDiff > 0.05`).

## Observed Behavior and Limitations

- **Master flags**: Both fixtures exercise the legacy defaults (fade on, compressor enabled). The explicit `bypassComp: true` path is covered by `tests/issue-14/run.mjs`. These expectations must stay valid when explicit bypass support lands.
- **No build/install**: This suite runs against an existing `hem` binary and committed `engine/engine.wasm`; it does not test rebuilding Rust or Blood artifacts.
- **No sampled/SF2/SFZ/HSP1/paged-plane fixtures**: Scope is limited to synthetic HMP2 v1/v2 non-sampled layouts.
- **Platform determinism**: `expectations.json` stores exact SHA-256 digests recorded on Linux aarch64 (DSP `2.10.0`, Blood `0.0.30`). Inspect rounding differences across architectures and toolchains before updating digests.
- **Loudness and true peak**: `hem analyze` values are regression diagnostics and not independently certified meters.

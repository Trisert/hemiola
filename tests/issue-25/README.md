# Issue #25 — Parallel Blood WASM Synthesis Prototype

Opt-in Bun Web Worker prototype comparing parallel per-channel Blood WASM synthesis against serial `render_project`, with deterministic ordered summation, preserved effect ordering, bounded memory, and optional native offline PCM comparison (`HEM_BIN`).

## How Effect Ordering & Determinism Work

Production `engine/engine.wasm` exports `render_staged(buf, len, out, floats, sr, stem, mode)`:

1. Each Bun worker (`worker.mjs`) renders one active channel with `stem = ch, mode = 1` (pre-master capture) into its own isolated `WebAssembly.Instance`, returning only the transferable pre-master stereo slice (`out[frames*2 .. frames*4)`).
2. The coordinator (`bench.mjs`) keeps at most `maxInflight` stems in flight/pending using a sliding window (`nextDispatch - nextCommit < maxInflight`) and folds completed stems into a single reusable `Float32Array` accumulator in **strict ascending channel order** (`0, 1, ..., N-1`).
3. A single host call `render_staged(..., stem = -1, mode = 2)` replays that summed pre-master stereo signal through master gain, the glue compressor (honoring bit 1 bypass `flags & 2`), the soft limiter, and the optional 10 ms end fade (`flags & 1`).

This guarantees bit-deterministic output regardless of worker completion order or pool size, while bounding buffered stem memory to `<= maxInflight * frames * 8` bytes (+1 accumulator).

## Running

Default mode runs lightweight synthetic correctness checks only (no heavy benchmark):

```sh
export TMPDIR="$(mktemp -d "$HOME/.cache/hem25.XXXXXXXX")"
bun tests/issue-25/bench.mjs
```

Compare against real offline `hem render` WAV output (`daw.js -> hem pack --strict -> hem render --strict`):

```sh
HEM_BIN="$PWD/rust/target/release/hem" bun tests/issue-25/bench.mjs
```

Enable the opt-in timing benchmark:

```sh
bun tests/issue-25/bench.mjs --bench --workers 2 --channels 4 --duration 2 --runs 3 --json "$TMPDIR/out.json"
```

Overrides: `HMP2_WASM=/path/to/engine.wasm`, `ISSUE25_BENCH=1`, `--max-inflight N`, `--keep-tmp`.

## Verified Controls

- **Separable HMP2 v1** (active master comp, soft limiter, reverb/delay/chorus sends, end fade): parallel staged matches serial within Float32 rounding (`< 1e-4`, `<= 1` PCM16 LSB), and matches bit-for-bit across `--max-inflight` window sizes.
- **Naive post-master sum control**: summing `render_project(stem = ch)` diverges markedly when master comp/limiter are active.
- **Bypass bit 1 & mute/solo**: muted channels are skipped and `flags & 2` bypass is preserved in `mode = 2` replay.
- **Non-separable controls**: `inspectPlan` flags sidechain ducking (`cf & 64`) and v2 bus drive/compressor (`bus_drive > 0` or `bus_flags & 1`), and checks verify they measurably diverge from serial.

## Limitations

- **Sidechain ducking (`cf & 64`)**: reads `key_prev` from another channel, so isolated stem renders see silence on the key.
- **v2 bus nonlinearities (`bus_drive > 0`, `bus_flags & 1`)**: tanh7 saturation and RMS compression on summed buses do not commute with per-channel summation.
- **Voice stealing (>1024 concurrent voices)**: serial mode shares a single global voice pool (hard cap 1024); isolated stems do not contend across channels.
- **Coordinator/IPC overhead**: `render_staged(mode = 2)` re-validates the full plan and allocates mixer state, and workers copy the plan buffer per dispatch; short clips may be slower than serial.
- **Legacy v1 mono `render_events`**: lacks a pre-master capture/replay ABI.

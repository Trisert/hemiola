# Issue #14 Native vs WebAssembly DSP Verification

Compares Hemiola's native Blood engine (`hem render`) and WebAssembly module
(`engine/engine.wasm`) under identical synthetic inputs, matching sample rate
(`48000` Hz), and matching channel mappings. Quantifies PCM16 sample error and
rejects non-finite output.

## Files

- `run.mjs` — Self-contained Bun ESM runner reusing `engine/host.mjs`,
  `lib/hmp2.mjs`, `tests/issue-30/fixtures/*`, and
  `tests/issue-6/generate.mjs` (no new binary fixtures).

## Running

```sh
T="$(mktemp -d "$HOME/.cache/hem14.XXXXXXXX")"
mkdir -p "$T/samples"
HEMIOLA_ROOT="$PWD" \
TMPDIR="$T" \
SB_DAEMON_SOCK="$T/d.sock" \
HEMIOLA_SAMPLES="$T/samples" \
HEM_BIN="$PWD/rust/target/release/hem" \
HMP2_WASM="$PWD/engine/engine.wasm" \
bun tests/issue-14/run.mjs
rm -rf "$T"
```

Optional: `--json <path>` writes the full quantified metrics report.

## What Is Verified

1. **ProjectIR v2 compiled events (`render_events`)**: `engine/host.mjs` renders
   a finite, non-silent mono preview from `hem events`.
2. **HMP2 v1 & v2 stereo (`render_project`)**: Master and stem `0` parity
   (`<= 1 LSB`), stereo separation, per-channel (L/R) error quantification, and
   negative control ensuring L/R channel swaps are detected.
3. **HMP2 v2 `master.bypassComp: true`**: Parity with header flag bit `1` set.
4. **Synthetic stereo sampler (`stereo-impulses.wav`)**: Hard-panned L/R plane
   parity (dense fixture) on master, stem `0`, and stem `1`,
   confirming exact impulse channel isolation.
5. **Convolution (`hem_convolve` + sampler convolution)**: Direct WASM 2-tap
   impulse check, non-finite input sanitization check, and comparison of the
   native wet plane to an independent WASM convolution of the dry plane.
6. **Error & non-finite rejection**: Rejects `NaN` / `±Infinity` in raw float
   outputs (including poisoned `render_events`/`render_project` wrappers),
   rejects `44100` Hz (`rc = 3`), rejects mismatched output float length
   (`rc = 1`), and rejects `NaN` in HMP2 master gain (`rc = 7`).

## Limitations

- Compares native `hem` PCM16 WAV outputs (no float32 WAV CLI path) against
  WASM float32 quantized to PCM16; sub-LSB differences (`<= 1 LSB`) can arise
  from native vs WASM math/rounding.
- `lib/hmp2.mjs` `validateHmp2` accepts `flags <= 7`; `renderHmp2WasmStrict`
  also handles paged sample planes (`flags & 8`) directly via `render_project`,
  though short synthetic fixtures stay below the `32M`-sample threshold and pack
  as dense (`flags & 4`).
- Uses the prebuilt `HEM_BIN` and committed `engine/engine.wasm` on Linux
  arm64; does not rebuild Rust or Blood artifacts.
- Synthetic 48 kHz fixtures only; SF2/SFZ/HSP1 multi-zone recordings and
  cross-architecture parity are outside this suite.

# Issue #21 — LP/BP/HP Filter Rapid Automation Verification

Standalone Bun test runner exercising the Cytomic TPT SVF channel insert filter (`engine/mix.blood`) in lowpass (`cf=4`), bandpass (`cf=36`), and highpass (`cf=20`) modes through production `engine/engine.wasm` (`render_project`), plus optional end-to-end verification of `daw.js -> ProjectIR -> hem pack --strict -> engine.wasm / hem render` when `HEM_BIN` is provided.

## What It Checks

1. **Validation & neutral compatibility**
   - Neutral bypass (`cf=0`) matches exact soft-limited dry input.
   - `cf=16` and `cf=32` without filter-enable bit `4` are accepted and bypass the filter.
   - Invalid `cf=52` (`4|16|32`), out-of-range cutoff/resonance/`NaN`, exp curve on resonance (`param=3`), and `ramp>0` exp cutoff to `0.0` are rejected with code `7`.
2. **Mode discrimination, parameter reach & DSP limits**
   - Two-tone (`120 Hz` + `6 kHz`) LP/HP separation and `1 kHz` BP resonance Q scaling.
   - JS numerical reference parity for LP, BP, and HP against `engine/mix.blood`.
   - Verifies `cutoff > 18000 Hz` clamping, `cutoff=0` fallback (`180 * 2^(brightness*6.3)`), `resonance=-1` default (`0.18 + 0.14*punch`), and the coefficient update deadband (`|dFc| <= 0.5 Hz`).
3. **Rapid cutoff & resonance sweeps and discontinuity controls**
   - Deterministic rapid alternating cutoff (`20..18000 Hz`) and resonance (`0.0..1.0`) sweeps, step transitions, and ramps (`0, 1, 8, 32, 128, 480` frames) crossing `128`-frame mixer block and `4096`-frame page boundaries.
   - Compares step discontinuities against static and slow-sweep controls on sawtooth, DC, and smooth 1 kHz resonant sine inputs (isolating filter-induced jumps at frame `4096`).
   - Asserts all outputs are finite, bounded by soft-limiter ceiling `0.98`, silence stays exact `0.0`, and extreme-amplitude (`±8.0`) bursts decay cleanly.
4. **End-to-end packing & native/WASM parity (`HEM_BIN` optional)**
   - Packs `// @hemiola 2` scripts with `filterMode: 'lowpass' | 'bandpass' | 'highpass'`, `cutoff`, `resonance`, and automation lanes using `hem pack --strict`.
   - Verifies packed `cf`, `cutoff`, `resonance`, and automation count reach `engine.wasm`, compares native `hem render` vs WASM PCM16 (`<= 1 LSB`), and checks LP/BP/HP/neutral outputs differ.

## Running

```sh
TMPDIR="$(mktemp -d "$HOME/.cache/iv.XXXXXX")"
HEMIOLA_ROOT="$PWD" TMPDIR="$TMPDIR" bun tests/issue-21/run.mjs
rm -rf "$TMPDIR"
```

Pass `HEM_BIN=/path/to/hem` to enable the end-to-end packing and native parity check, `HMP2_WASM=/path/to/engine.wasm` to target a different WASM build, or `--json <path>` to write structured metrics. No Node, npm, builds, network, daemon, or binary fixtures are required.

## Measured Limitations

- `cutoff` is validated up to `20000 Hz` in HMP2, but clamped to `[20, 18000] Hz` in `engine/mix.blood`.
- Bandpass output uses unnormalized Cytomic SVF `v1` (resonant gain scales with `Q` up to `8.0`, ~`+18 dB`), so moderate input amplitudes can hit the soft limiter at `0.98` when `resonance=1.0`.
- SVF coefficients update only when `|dFc| > 0.5 Hz` or `|dQ| > 0.002`.
- When filter bit `4` is set and `cutoff=0`, the filter uses `180 * 2^(brightness*6.3) Hz` instead of bypassing.
- Rapid step automation (`ramp=0`) at high resonance (`res=1.0`, `Q=8.0`) produces sharp sample-to-sample jumps (measured up to `0.783` LP, `0.962` BP, `0.902` HP on a `0.2`-amp `1 kHz` resonant sine vs `0.195` static / `0.207` slow ramp; all outputs remain bounded by soft limiter ceiling `0.98`) because coefficients change instantaneously with no internal smoothing.
- `lib/hmp2.mjs` `validateChannel` rejects `cf >= 16` (`flags & ~15`), so HP (`20`) and BP (`36`) plans must be built directly or via `hem pack`.

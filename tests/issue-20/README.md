# Issue #20: Detuned Saw Unison Foldback Measurement

Standalone Bun harness that exercises the real Hemiola path (`shared/daw.js` -> `ProjectIR` -> `hem pack --strict` -> HMP2 v2 -> `engine/engine.wasm` `render_project`) to measure `va_pad` (preset 7, `PolyBlepOsc` saw + sub-octave sine + `CytomicSvf`) foldback aliasing and harmonic mismatch against an 8x oversampled reference across pitches and `1, 3, 5, 9` voices.

## Run

```sh
# Fast smoke test (default: C3, C5, C7, C8; 0.5 s; 8192-pt FFT; 1 rep)
bun tests/issue-20/run.mjs --smoke

# Full coordinator sweep (C2..C8; 1.0 s; 16384-pt FFT; 1 warmup + 3 timed reps)
bun tests/issue-20/run.mjs --full --json /tmp/issue-20.json

# Optional tuning / stereo spread flags
bun tests/issue-20/run.mjs --smoke --detune 25 --spread 0
```

Environment variables:

- `HEM_BIN`: path to the prebuilt `hem` binary (defaults to `rust/target/release/hem`).
- `HMP2_WASM`: optional override for `engine/engine.wasm`.
- `HEMIOLA_ROOT`: repository root for `hem`.
- `TMPDIR`: scratch directory for temporary `.js`, `.hmp2`, and parity `.wav` files (cleaned up on exit).

## Methodology

- **Target voice**: `va_pad` (preset 7) with `brightness: 1.0`, `punch: 1.0`, `vel: 0.5`, `attack: 0`, `decay: 0`, `sustain: 1`, `release: 0.01`, `bypassComp: true`, `spread: 0` (mono sum, verified `L == R`), and `master.gainDb: -12` + `channel.gainDb: -6`.
  - `brightness: 1.0` bypasses the trailing one-pole filter (`dry_mix = 1.0`).
  - `vel: 0.5` keeps peak voice amplitude below the internal `[-1, 1]` clamp.
  - The steady-state analysis window starts after `filter_env` decays to `< 1e-7`, where `CytomicSvf` settles to `fc = 3620 Hz, Q = 0.8`, and ends before the 480-sample master fade-out.
  - Master soft-limiter (`y = x / (1 + 0.35 * |x|)`) is analytically inverted (`x = y / (1 - 0.35 * |y|)`) on raw `f32` WASM samples before FFT analysis.
- **Reference**: 8x oversampled (`384 kHz`) float64 quadratic PolyBLEP saw decimated to `48 kHz` with a 513-tap Kaiser-windowed sinc FIR (`fc = 20200 Hz`, `beta = 9.0`, exact integer 32-sample group delay at `48 kHz`), followed by the exact same `48 kHz` sub-octave sine (`f/2`) and `CytomicSvf(3620, 0.8)`. Putting the identical `48 kHz` SVF after decimation isolates oscillator aliasing/rolloff from SVF bilinear warping.
- **Self-checks**:
  - Compares the 8x oversampled reference against an exact band-limited additive Fourier saw (`k * f < 24 kHz`) on `C7 v1` and prints `refFloorDb`, `nonHarmDiff`, and `harmMagMismatchDb`.
  - Compares `engine/engine.wasm` `f32` output against `HEM_BIN render --strict` PCM16 WAV on `C7 v1`.
- **Harmonic vs alias separation** (in `[20 Hz, 20000 Hz]`, 4-term Blackman-Harris window, `±5`-bin mask around `0.5 * f_v` and integer harmonics `k * f_v < 24 kHz` for each voice):
  - `aliasDb`: WASM energy in non-harmonic bins relative to total reference energy.
  - `harmMagMismatchDb`: magnitude-only difference at harmonic bins (`(|WASM| - |REF|)^2`).
  - `harmCplxMismatchDb`: complex difference at harmonic bins (`|WASM - REF|^2`), which includes phase/tuning drift and any alias colliding with a harmonic bin.
  - `mask%`: percentage of in-band bins covered by the harmonic mask.
  - `topAliasHz(kN:pred)`: strongest non-harmonic bin in WASM and, for `v = 1`, the nearest folded saw harmonic `|k * f0 - m * 48000|`.
- **Matched loudness & CPU**: Measures steady-state pre-limiter RMS (`preMatchRmsDb`), computes the linear makeup gain (`trimDb`) to reach `-24 dBFS` RMS (not ITU-R BS.1770 LUFS), and reports wall time (`wallMs`), `process.cpuUsage()` (`cpuMs`), and normalized CPU per voice-second (`ms/v·s`).

## Caveats

- **Masking at low pitches**: For low pitches and wide unison stacks (especially `C2`/`C3` with 5 or 9 detuned voices), legitimate harmonics cover a large fraction of `[20 Hz, 20 kHz]`. Read `aliasDb` alongside `mask%`: high `mask%` means folded energy can hide inside masked harmonic bins.
- **Unison beating vs window length**: With multiple detuned voices, destructive beating during a short analysis window lowers `preMatchRmsDb` and total reference energy `E_ref`, shifting dB ratios (`aliasDb`, `harmMagMismatchDb`) upward relative to steady multi-cycle averages.
- **Smoke timing is noisy**: `--smoke` runs 1 cold/unwarmed render per case and can include WASM compilation or scheduler jitter. Use `--full` (1 warmup + 3 timed reps, 1.0 s renders) on an idle machine for timing comparisons.
- **Preset scope**: Only `va_pad` (preset 7, `Q = 0.8`) is swept; `acid_bass` (preset 5) shares the same `PolyBlepOsc` saw and sub sine but adds higher resonance (`Q = 5.2`).
- **Pre-limiter RMS**: `trimDb` matches linear pre-limiter RMS at `-24 dBFS`, not perceived K-weighted loudness. `engine/mix.blood` applies `mx_soft_limit` even when `bypassComp: true`.
- **Spread = 0**: Default sweeps use `spread: 0` so panning does not confound mono sum comparison; pass `--spread` to inspect stereo layouts (note: reference pan law assumes `spread: 0` or equal-power `cos(2*pi*(pan+1)/8)`).

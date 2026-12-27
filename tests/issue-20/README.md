# Issue #20: Detuned Saw Unison Foldback Measurement

Standalone Bun harness that exercises the real Hemiola path (`shared/daw.js` -> `ProjectIR` -> `hem pack --strict` -> HMP2 v2 -> `engine/engine.wasm` `render_project`) to measure `va_pad` (preset 7, `PolyBlepOsc` saw + sub-octave sine + `CytomicSvf`) foldback aliasing and harmonic mismatch against an 8x oversampled reference across pitches and `1, 3, 5, 9` voices.

## Run

```sh
# Fast smoke test (default: C3, C5, C7, C8; 0.5 s; 8192-pt FFT; 1 rep)
bun tests/issue-20/run.mjs --smoke

# Full coordinator sweep (C2..C8; 1.0 s; 16384-pt FFT; 1 warmup + 3 timed reps)
bun tests/issue-20/run.mjs --full --json /tmp/issue-20.json

# Optional detune override (mono metric requires --spread 0)
bun tests/issue-20/run.mjs --smoke --detune 25 --spread 0
```

Environment variables:

- `HEM_BIN`: path to the prebuilt `hem` binary (defaults to `rust/target/release/hem`).
- `HMP2_WASM`: optional override for `engine/engine.wasm`.
- `HEMIOLA_ROOT`: repository root for `hem`.
- `TMPDIR`: scratch directory for temporary `.js`, `.hmp2`, and `.wav` files (cleaned up on exit).

`--json` requires a new path and publishes the completed report via an exclusive hard link. Unknown flags, duplicate value flags, missing flag values, and nonzero `--spread` exit non-zero.

## Methodology

- **Three isolated phases**:
  1. **Level match**: renders an untimed probe (`channel.gainDb: 0`, `master.gainDb: -6`), writes a temporary stereo PCM16 WAV, measures integrated loudness via `hem analyze`, adjusts `channel.gainDb` and `master.gainDb` within HMP2 limits (`<= +6 dB` each), and re-packs with `hem pack --strict`. Before timing, every measurement must be within 0.14 LU of −24 LUFS and the overall spread plus 0.01 LU for rounding must be below 0.3 LU.
  2. **Timed renders**: runs only `render_project` on each level-matched HMP2 buffer (no reference synthesis, FFT, or disk I/O inside the timing loop) and reports wall time, `process.cpuUsage()`, and CPU per voice-second (`ms/v·s`).
  3. **Spectral diagnostic**: analyzes the level-matched renders separately against the 8x oversampled reference, runs reference self-checks, and checks stereo native parity.
- **Target voice**: `va_pad` (preset 7) with `brightness: 1.0`, `punch: 1.0`, `vel: 0.5`, `attack: 0`, `decay: 0`, `sustain: 1`, `release: 0.01`, `bypassComp: true` (HMP2 flag bit 1 verified), and `spread: 0` (mono sum required and verified `L == R`).
  - `brightness: 1.0` bypasses the trailing one-pole filter (`dry_mix = 1.0`).
  - `vel: 0.5` keeps peak voice amplitude below the internal `[-1, 1]` clamp.
  - The analysis window starts after `filter_env` decays to `< 1e-7`, where `CytomicSvf` settles to `fc = 3620 Hz, Q = 0.8`, and ends before the 480-sample master fade-out.
  - Master soft-limiter (`y = x / (1 + 0.35 * |x|)`, clamped to packed `ceiling` from `fxOff + 60`) is inverted (`x = y / (1 - 0.35 * |y|)`) only after asserting `|y| < ceiling` strictly on every stereo sample.
- **Reference**: 8x oversampled (`384 kHz`) float64 quadratic PolyBLEP saw decimated to `48 kHz` with a centered zero-phase 513-tap Kaiser-windowed sinc FIR (`fc = 20200 Hz`, `beta = 9.0`, `±256` taps at `384 kHz` = `±32` samples at `48 kHz` window, **0 net sample delay**), followed by the identical `48 kHz` sub-octave sine (`f/2`) and `CytomicSvf(3620, 0.8)`.
- **Self-checks**:
  - Built-in harness checks: rejects clamped peaks in `unlimit`, verifies a synthetic `22.9 kHz` tone is detected in both `ultra20kTo24kHz` and full-band `aliasDb`, and verifies stereo parity catches an R-only fault.
  - Compares the 8x oversampled reference against an exact band-limited additive Fourier saw (`k * f < 24 kHz`) on `C7 v1` (`refFloorDb`, `aliasDiffDb`, `harmMagMismatchDb`, `harmCplxMismatchDb`).
  - Compares `engine/engine.wasm` stereo output against `HEM_BIN render --strict` PCM16 WAV on `C7 v1` across **both L and R**: `maxPostLimDiffLsb` scales only the post-limiter difference by `32768`; `preLimDiffDb` reports the unlimited float difference separately.
- **Full-band harmonic vs alias separation** (`[0, 24000 Hz]` including DC and `20–24 kHz`, 4-term Blackman-Harris window, `±5`-bin mask around `0.5 * f_v` and `k * f_v < 24 kHz`):
  - `aliasDb`: WASM energy in non-harmonic bins relative to total reference energy.
  - `aliasDiffDb`: complex difference energy (`|WASM - REF|^2`) in non-harmonic bins.
  - `aliasBandDb`: breakdown of `aliasDb` across `dcTo20Hz`, `audio20To20kHz`, and `ultra20kTo24kHz` (catches high-frequency foldback such as `C8 k=6` near `22.9 kHz`).
  - `harmMagMismatchDb` / `harmCplxMismatchDb`: magnitude-only and complex difference at masked harmonic bins (captures phase/tuning drift and alias energy colliding with masked harmonics).
  - `coverage`: `harmonicLines`, `maskedBins`, `totalBins`, `maskedBinPct`, `unmaskedBinPct`, `maskSaturated` (`>= 50%`), and `foldedInMaskPct` (fraction of predicted folded harmonics in `(24 kHz, 144 kHz]` that land inside masked bins).
  - `topAliasHz(kN:pred e=err)`: strongest non-harmonic bin in WASM and, for `v = 1`, the nearest folded saw harmonic `|k * f0 - m * 48000|` with error in Hz.

## Caveats

- **Masking at low pitches**: For low pitches and wide unison stacks (especially `C2`/`C3`), `±5`-bin masks cover a large share of `[0, 24 kHz]` and predicted folded harmonics (flagged with `!` when `mask% >= 50` or `foldMsk% >= 50`). Low `aliasDb` in those rows does **not** imply low aliasing; inspect `harmMagMismatchDb`, `harmCplxMismatchDb`, and `aliasDiffDb` alongside `mask%` and `foldMsk%`.
- **Unison beating vs window length**: With multiple detuned voices, destructive beating within a short analysis window can shift dB ratios relative to longer multi-cycle averages.
- **Smoke timing is noisy**: `--smoke` runs 1 unwarmed render per case. Use `--full` (1 warmup + 3 timed reps, 1.0 s renders) on an idle machine for timing comparisons.
- **Preset scope**: Only `va_pad` (preset 7, `Q = 0.8`) is swept; `acid_bass` (preset 5) shares the same `PolyBlepOsc` saw and sub sine with higher resonance (`Q = 5.2`).
- **Mono only**: The mono foldback metric enforces `spread: 0` so stereo panning does not confound mono sum comparison.
- **Soft limiter still active**: `engine/mix.blood` applies `mx_soft_limit` even when `bypassComp: true`. Level-matched renders stay below the clamp ceiling and are verified strictly before inversion.

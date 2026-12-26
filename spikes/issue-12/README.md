# Issue #12 Spike: Complementary STFT Transient / Sustained Separation

Standalone, zero-dependency Bun ESM experiment separating transient and sustained content using complementary Wiener masks derived from temporal and spectral median filtering (HPSS-style) over a periodic Hann `N/8` STFT.

## STFT & Masking Convention

Matches `rust/src/render_plan/sampler/phase.rs`:

- FFT size `N = 2048` (configurable power of 2 in `[128, 8192]`)
- Hop size `H = N / 8` (`256` at `N = 2048`)
- Periodic Hann window: `w[j] = 0.5 - 0.5 * cos(2 * pi * j / N)`
- Pre-roll and post-roll frames ensure every sample is covered by 8 windows with squared overlap sum `OVERLAP_SUM = 3.0`
- Complementary Wiener masks per time-frequency bin:
  - `H[t, k]` = temporal median of magnitude across `timeWindow` frames (default `17`)
  - `P[t, k]` = spectral median of magnitude across `freqWindow` bins (default `17`)
  - `m_sustained = H^p / (H^p + P^p)`, `m_transient = 1 - m_sustained` (default `p = 2`; normalize both magnitudes by their maximum before exponentiation, split equally when both are zero)

The complementary masks reconstruct the input to floating-point precision. The test compares the unclamped sum of the quantized stems to the mixture, requires an error of at most two PCM16 units and rejects clipping in either stem or the mixture. The experiment accepts up to 480,000 input samples.

## CLI Usage

```sh
bun spikes/issue-12/cli.mjs --out /path/to/output-dir
```

Optional bounded flags: `--sample-rate`, `--fft-size`, `--time-window`, `--freq-window`, `--power`.

Outputs (mono 16-bit PCM WAV + report):

- `mixture.wav` — original synthetic mixture (leading silence, isolated Dirac impulses & short bursts, sustained harmonic tone, overlapping section, harmonic decay tail, trailing silence)
- `ref_transient.wav` — isolated ground-truth transient component
- `ref_sustained.wav` — isolated ground-truth sustained component
- `stem_transient.wav` — separated transient stem
- `stem_sustained.wav` — separated sustained stem
- `stem_sum.wav` — integer sum of the two quantized PCM16 stems
- `residual.wav` — `stem_sum - mixture` in PCM16 units
- `report.json` — parameters, overlap-sum error, mask complementarity, reconstruction error, clipping counts, per-region metrics, and isolated leakage diagnostics (`listeningPerformed: false`)

## Verification

```sh
bun test --timeout 60000 ./spikes/issue-12/stft.test.mjs
```

## Limitations

- Objective metrics only; no listening evaluation was performed.
- Synthetic mono 48 kHz test fixture only (no real recordings, stereo phase linking, or musical mix evaluation).
- Fixed `N = 2048` (~42.7 ms) window introduces temporal smearing / pre-ringing around sharp impulses and boundary bleed near silence edges.
- Short percussive tails tend to stay in the transient stem, while longer harmonic decay tails migrate toward the sustained stem; overlap between broadband noise and dense harmonic chords degrades separation.
- Median-filter HPSS in JS is intended as a bounded spike, not production real-time DSP.

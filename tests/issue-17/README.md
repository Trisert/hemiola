# Issue #17: Master Compressor Gain Reduction, Bypass, Attack, and Recovery

Synthetic measurement harness verifying Hemiola's master glue compressor through the real production path (`shared/daw.js` → ProjectIR → Rust HMP2 packing → native Blood → PCM16 stereo WAV).

## What It Tests

- **Real bypass vs active processing**: Pairs `master: { gainDb: 0, ceilingDb: -0.18, bypassComp: true }` against `bypassComp: false`. Asserts HMP2 validity (`lib/hmp2.mjs`), header flag bits (`5`/`7` for dense-sampler cases, `1`/`3` for synth cases), and that toggling `bypassComp` modifies **only** byte offset 6 (bit 1).
- **Pre-limiter isolation**: Uses `ceilingDb: -0.18` (`0.9795`, strictly inside HMP2 `0.5..0.98`) so bypass stays below the hard clamp, then inverts Blood's always-on soft limiter (`x = y / (1 - 0.35 * |y|)`) to separate compressor gain reduction from soft limiting.
- **Stimuli (synthetic only)**:
  - `ctrl_quiet_1k`: 1 kHz sine at `-24.4 dBFS` (below the `-12 dB` threshold / `-15 dB` knee bottom) — zero-GR control.
  - `tone_1k_step`: 1 kHz stepped sine (`0.06 → 0.90 → 0.06`, 0.25–0.85 s loud) — cleanest attack/recovery curve.
  - `bass_80hz_step` / `bass_220hz_step`: stepped sines below and above the 110 Hz sidechain HPF.
  - `kick_clean` / `kick_probe`: synthetic pitch-swept kick (180→50 Hz + 2.8/4.3 kHz click), standalone and with a sub-threshold `-32 dBFS` 1 kHz probe tone to read out recovery after the kick decays.
  - Native synth presets (isolated single channel, `gainDb: 3`, `pan: 0`): `synth_kick` (`kick`), `synth_sub_bass` (`sub_bass`), `synth_acid_bass` (`acid_bass`), `synth_fm_lead` (`fm_lead`).
- **Model parity**: Runs the exact default `engine/mix.blood` compressor equation (110 Hz HPF `0.985704`, threshold `-12 dB`, ratio `3:1`, 6 dB soft knee, attack `0.9979188` ≈ 10 ms, release `0.9998264` ≈ 120 ms) on the recovered bypass input and checks PCM16 delta vs the active Blood render.

## Command

```sh
TMPDIR="$(mktemp -d "$HOME/.cache/hem17.XXXXXXXX")"
trap 'rm -rf "$TMPDIR"' EXIT
flock "$HOME/.cache/hem-five-heavy.lock" \
  env TMPDIR="$TMPDIR" HEMIOLA_ROOT="$PWD" \
  HEM_BIN="$PWD/rust/target/release/hem" \
  OUT_JSON="$PWD/tests/issue-17/results.json" \
  node tests/issue-17/run.mjs
```

## Key Results (48 kHz, release build)

| Case | Category | Steady GR (dB) | Max Win GR (dB) | Attack 50/63/90 (ms) | Recovery 50/63/90 (ms) | Makeup (dB) | Crest Δ (dB) | Model max Δ (LSB) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `ctrl_quiet_1k` | control | — | 0.000 | — | — | 0.000 | 0.000 | 0 |
| `tone_1k_step` | sustained_tone_wav | -6.461 | -6.461 | 12.5 / 17.5 / 47.5 | 87.5 / 122.5 / 277.5 | +5.230 | +5.146 | 1 |
| `bass_80hz_step` | bass_wav | -3.611 | -3.611 | 37.5 / 37.5 / 62.5 | 87.5 / 137.5 / 287.5 | +2.842 | +2.527 | 1 |
| `bass_220hz_step` | bass_wav | -5.885 | -5.885 | 37.5 / 37.5 / 62.5 | 87.5 / 137.5 / 287.5 | +4.739 | +4.460 | 1 |
| `kick_clean` | kick_wav | — | -1.855 | peak @ 25.0 | 90.0 / 130.0 / 290.0 | +1.177 | +1.028 | 1 |
| `kick_probe` | kick_wav_probe | — | -1.861 | peak @ 25.0 | 90.0 / 130.0 / 290.0 | +1.177 | +1.030 | 1 |
| `synth_kick` | kick_synth | — | -2.450 | peak @ 35.0 | 100.0 / 140.0 / 300.0 | +1.579 | +0.662 | 1 |
| `synth_sub_bass` | bass_synth | -1.049 | -1.062 | 37.5 / 37.5 / 87.5 | — | +0.811 | +0.569 | 2 |
| `synth_acid_bass` | bass_synth | -3.410 | -3.479 | 62.5 / 87.5 / 162.5 | — | +2.553 | +2.505 | 2 |
| `synth_fm_lead` | sustained_tone_synth | -7.079 | -7.081 | 15.0 / 25.0 / 55.0 | 95.0 / — / — | +5.683 | +5.203 | 1 |

Full machine-readable output is stored in [`results.json`](results.json).

### Observations

- **Real bypass integrity**: `ctrl_quiet_1k` produced `0` differing PCM16 samples out of `95,040` (`rmsError = 3.74e-18`), and every case differed in HMP2 strictly at header byte 6 (bit 1).
- **Sidechain 110 Hz HPF**: At identical input level, `bass_80hz_step` incurred `2.27 dB` less steady GR than `bass_220hz_step` and `2.85 dB` less than `tone_1k_step`. Likewise, `synth_sub_bass` (`c2`, low harmonics) compressed by `-1.05 dB` vs `-3.41 dB` for harmonic-rich `synth_acid_bass` (`c2`).
- **Matched-level crest change**: When active RMS is gain-matched back to bypass RMS, crest factor increases (`+5.15 dB` on `tone_1k_step`, `+5.20 dB` on `synth_fm_lead`, `+0.66–1.03 dB` on kicks) because the initial attack transient escapes before the compressor settles.
- **Exact DSP parity**: Active PCM16 renders matched the `engine/mix.blood` model within `0–2 LSB` (`rmsError <= 1.1e-5`) across all 10 cases. Recovery tracks the 1-pole `120 ms` time constant (`122.5 ms` for `63.2%`, `277.5 ms` for `90%` on 5 ms windows of `tone_1k_step`).

## Limitations

- Tests the default `render_plan.rs` master compressor settings (`threshDb: -12`, `ratio: 3:1`) through the unmodified `shared/daw.js` API; `shared/daw.js` does not yet expose `master.comp` threshold/ratio overrides.
- `synth_sub_bass`, `synth_acid_bass`, and `synth_fm_lead` decay to silence without a pilot tone, so full `recovery63`/`recovery90` crossings are not observable in their PCM tails (windowed `bypassRmsDb <= -45 dBFS` is excluded).
- `attack`/`recovery` timings are quantized to the measurement window (`5 ms` for `tone_1k_step`, `10 ms` for kicks/`fm_lead`, `25 ms` for low-frequency bass to span integer cycles at 80 Hz).
- Matched-level makeup gain is computed post-render in software for analysis only; Hemiola's master compressor has no automatic makeup gain.
- No subjective listening was performed (numerical/PCM analysis only).

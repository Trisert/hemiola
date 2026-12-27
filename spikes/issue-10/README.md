# Bass tracking experiment (#10)

Standalone Bun spike evaluating an adaptive monocomponent glide window and glide-only matching strategy against the baseline 100 ms tracker and earlier fixed shorter-window / velocity-prediction ablations. Production files (`scripts/analyze-partials.mjs` and Rust/Blood code) are unchanged.

## Running

From the repository root with `ffmpeg` and a release `hem` binary available:

```sh
HEM_BIN="$PWD/rust/target/release/hem" bun spikes/issue-10/evaluate.mjs
```

Optional environment variables:
- `HEM_CHECK_FULL=1`: render the expanded `HEM_BIN` matrix (coordinator full check).
- `OUT_JSON=/path/to/report.json`: write full structured JSON results atomically (`wx` semantics: refuses to overwrite an existing file).
- `SKIP_GATE1=1`: skip subprocess parity checks against `scripts/analyze-partials.mjs`.
- `SKIP_HEM=1`: skip `HEM_BIN` end-to-end WAV render checks.

Gate 1 compares every header, partial, and link byte (masking the eight residual bytes per hop) against `scripts/analyze-partials.mjs` across all 13 synthetic fixtures (10 original + 3 extra controls: `pair_55_73`, `kick_plus_bass`, `bass_glide_up`). Residual noise is disabled in both renderers; `analyze-exp.mjs` mirrors `EDGES = [90, 450, ...]` + `bandOf` + `lowFraction` from `scripts/analyze-partials.mjs` on base `b5d8ad6`. Attack envelope metrics use the deterministic JS oscillator mirror (`renderHsp48k`) followed by a 65-tap Blackman-windowed sinc anti-aliasing low-pass filter (`10.5 kHz` cutoff) before 2:1 decimation to 24 kHz. Separate `HEM_BIN` renders read both stereo channels (`readWav48k`) and enforce pass/fail thresholds on frame count, non-silence, `hem/mirror RMS`, raw and normalized envelope NRMSE, and right-channel leakage (`pan: -1`).

## Files

- `fixtures.mjs`: deterministic 24 kHz stereo synthetic controls (`kick_*`, steady tones, bass chord, vibrato, step, plus extra `pair_55_73`, `kick_plus_bass`, `bass_glide_up`).
- `analyze-exp.mjs`: experimental HSP1 partial analyzer implementing baseline, fixed shorter windows, predictive matching (`pred-vel`, `pred-vel-ema`, `pred-vel-inst`), and adaptive monocomponent glide window/matching variants (`glide-win`, `glide-win+pred`, `glide-win+match`, `glide-win+match+lead`).
- `evaluate.mjs`: Gate 1 parity check, ablation sweep, pitch-miss/coverage reporting, summary tables, `HEM_BIN` threshold verification, and exclusive atomic JSON reporting.
- `self-test.mjs`: targeted regression tests for all-miss/null failure handling, `verifyWithHem` rejection of scaled/shifted/leaky renders, 15 kHz filtered vs naive decimation, and `OUT_JSON` overwrite refusal.

## Adaptive glide strategy

On each hop, the low band (`20..225 Hz`) is analyzed with both the 100 ms Hann window (`W=2400`) and a short Hann window (`W=720` = 30 ms or `W=960` = 40 ms). A frame is classified as a core monocomponent glide only when:
1. Short-window main-lobe energy fraction `nearFrac >= 0.90` and concentration `conc >= 0.70` (rejects multi-tone chords and beating close pairs).
2. Short-window peak power exceeds the 100 ms window peak power by `>= 1.25x` (stays on 100 ms for steady tones and vibrato).
3. Short-window dominant frequency moves monotonically across `[f-1, f, f+1]` in the same direction with `2 <= |df| <= 45 Hz/hop` (rejects oscillating beat interference and discrete steps).

Non-glide frames keep the exact 100 ms window and baseline matching distance. On `isGlide` frames (core glide frames in `glide-win+match`, plus adjacent edge frames in `glide-win+match+lead`), those variants additionally:
- Seed velocity from the short-window hop delta when a partial below `225 Hz` has no prior tracked velocity (`hasVel === false`), preventing repeated births on fast post-onset drops (`kick_fast`).
- Drop low-band short-window Hann sidelobes below `-26 dB` (`0.0025 * domLow`) of the dominant short-window low peak.
- Widen the low-band matching frequency gate (`max(18, 0.08 * f)` vs baseline `max(12, 0.032 * f)`) on **core** glide frames only (`isCore && a.freq < 225`).

`glide-win+match+lead` extends `isGlide` (and therefore the short window, `glideVel` fallback, and `sidelobeFloor` on `<225 Hz` partials) to adjacent glide edges (pre-onset long-window bleed and sharp onset/offset edge frames), while keeping the widened `freqGate` restricted to `isCore`.

## Quick-run findings (base `b5d8ad6`, Bun 1.5.0)

Gate 1 passed byte-for-byte on all 13 fixtures (`partialBytes`). Summary across the 4 kick fixtures (`kick_classic`, `kick_fast`, `kick_sub_long`, `kick_multi`), steady tones, close-note controls, and step control:

| Variant | Kicks births | Post-atk | Bass post | Switches | rmsCent | envNRMSE | preRing | crestErrDb | `t55_c` | `chord%` | `chLow2%` | `stepFL` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `base` | 139 | 99 | 68 | 9 | 73.4 | 0.561 | 0.136 | 1.87 | 0.17 | 65.9 | 65.9 | 0 |
| `win-1200` | 192 | 135 | 57 | 21 | 46.8 | 0.543 | 0.041 | 1.37 | 0.38 | 1.2 | 4.7 | 0 |
| `pred-vel` | 136 | 96 | 65 | 8 | 73.4 | 0.577 | 0.138 | 1.48 | 0.17 | 65.9 | 65.9 | 0 |
| `win-1200+pred-vel` | 179 | 125 | 47 | 10 | 47.9 | 0.531 | 0.041 | 0.66 | 0.38 | 1.2 | 4.7 | 0 |
| `adapt-720` | 157 | 120 | 89 | 20 | 54.5 | 0.504 | 0.136 | 1.26 | 0.17 | 65.9 | 65.9 | 0 |
| `adapt-720+match` | 125 | 89 | 58 | 6 | 54.5 | 0.504 | 0.136 | 0.70 | 0.17 | 65.9 | 65.9 | 0 |
| `adapt-720+match+lead` | 178 | 89 | 58 | 1 | 41.4 | 0.507 | 0.098 | 0.38 | 0.17 | 65.9 | 65.9 | 0 |

Per-kick `adapt-720+match` vs `base` (`bassPost` / `envNRMSE`):
- `kick_classic`: `5 / 0.496` vs `7 / 0.536`
- `kick_fast`: `11 / 0.496` vs `12 / 0.561`
- `kick_sub_long`: `4 / 0.508` vs `5 / 0.537`
- `kick_multi`: `38 / 0.516` vs `44 / 0.609`

Real `HEM_BIN` quick check (7 renders): all passed threshold checks (`hem/mirRMS` in `[0.78, 1.05]`, `rawEnvNRMSE <= 0.22`, `shapeEnvNRMSE <= 0.05`, `R/L <= 0.01`, `frameDiff <= 480`). `kick_classic` `hem/refRMS` moved from `0.708` (`base`, `hem/mirRMS=0.907`) to `0.829` (`adapt-720+match`, `0.880`) and `0.849` (`adapt-720+match+lead`, `0.875`), while `tone_110` stayed identical at `0.842` (`mirror/refRMS=0.991`, `hem/mirRMS=0.849`, `R/L=0.0000`). The `0.849–0.907` `hem/mirRMS` spread is consistent with level-dependent attenuation downstream of the JS mirror (`master: { bypassComp: true }` still leaves the engine soft limiter active; exact internal cause in Blood is not isolated here). The `chLow2%` column above reports the 55+73 Hz subset inside `tone_bass_chord` (distinct from the standalone `pair_55_73` control printed in `evaluate.mjs` extras).

With anti-aliased decimation (`10.5 kHz` 65-tap Blackman-windowed sinc FIR; 15 kHz tone RMS drops from `0.707` naive to `4.25e-3` full / `5.01e-5` steady-state), kick `envNRMSE` and `preRing` values matched the table above. Pitch-coverage reporting shows `0/169` missing kick hops for all variants, while the aggressive fixed-window ablation `win-720` misses `170/170` component-hops on `pair_55_73` (flagged by `checkRowCompleteness`, printing `—` and causing `evaluate.mjs` to exit `1` rather than silently passing a null row).

## Caveats

- `adapt-720+match+lead` cuts kick fundamental switches to `1` (`0` on `kick_classic`, `kick_sub_long`, `kick_multi`) and pre-ring to `0.098`, but raises total births (`178` vs `139`) due to near-onset births on `kick_multi` (`147` vs `102`); post-attack and bass post-attack births remain lower than baseline (`89`/`58` vs `99`/`68`).
- `adapt-720+match` lowers total births (`125`), post-attack births (`89`), bass post-attack births (`58`), switches (`6`), and every per-kick `envNRMSE`, with a `+0.8` cent difference on `kick_sub_long` (`37.8` vs `37.0`).
- Slow glides below `2 Hz/hop` (e.g., `bass_glide_up`, `~1.38 Hz/hop`) do not trigger the adaptive window and stay at baseline.
- `kick_plus_bass` triggers only 2–3 frames, keeping `mixBP=21` and `mixEnv=0.689` while lowering `mix_c` (`145.7` to `99.9` / `97.6`).
- Detector uses 1-hop lookahead (`f+1`) for core glide classification (and `f+2` for `+lead` pre-onset bleed suppression).
- Residual noise synthesis and perceptual listening were not evaluated. Keep production unchanged until evaluated on real recordings and residual-band interaction.

# Issue #29: Acoustic Articulation and Humanization Evaluation

Concise, standalone Bun regression test evaluating Hemiola's v2 expression, articulation, vibrato, and deterministic groove/humanization pipeline using synthetic audio only (no external recordings, no daemons, no builds).

## Running

```sh
export HEMIOLA_ROOT="$PWD"
export TMPDIR="$(mktemp -d "$HOME/.cache/hem29.XXXXXXXX")"
export HEM_BIN="$PWD/rust/target/release/hem"
bun tests/issue-29/articulation-humanize.mjs
```

Set `KEEP_TMP=1` to inspect generated scripts, `.hmp2` plans, and rendered WAVs in the isolated temporary directory.

## Checks

1. **Dry vs. expressive at matched integrated loudness (`hem render` + `hem analyze`)**: Synthesizes a mono 48 kHz PCM16 harmonic tone into the isolated `HEMIOLA_SAMPLES` directory (`synthMix: 0`), renders a dry (`natural`, no groove) phrase and an expressive (`legato`, `phraseBeats: 4`, `breathMs: 120`, `arc: 0.35`, vibrato, `swing: 0.14`, `humanize: 0.008`, `humanizeGain: 0.15`) phrase with `master.bypassComp: true`, attenuates the louder render downward to match `integratedLoudnessLufs` within `0.25` LU, and checks zero clipping, `truePeakDb < 0`, low DC offset, waveform RMS divergence, `hem analyze` metric deltas, and phrase-boundary breath attenuation.
2. **Seed reproducibility**: Confirms byte-identical `.hmp2` plans and rendered WAVs across repeated runs, non-zero event seeds matching the channel-ID hash, and distinct seeds/jitter vectors for distinct channel IDs.
3. **Note overlaps**: Parses packed HMP2 events to verify `natural`, `staccato`, `tenuto`, `marcato`, and `legato` gate/accent shaping, chord attack grouping within 25 ms (1200 frames), 10 ms (480 frame) legato overlap across small gaps (<= 100 ms), isolation across wide gaps (> 100 ms), and `breathMs` overriding `legato` at phrase boundaries with the `0.35 * gap` floor.
4. **Timing limits**: Verifies negative humanized starts clamp to frame 0, `channel.groove.humanize > 0.25` clamps to `0.25`, `channel.groove.swing > 0.5` clamps to `0.5`, events starting at or humanized past `durationSec` are dropped, and invalid `expression` bounds (including vibrato on non-sampler channels) are rejected by `hem check`.
5. **Velocity and gain bounds**: Verifies `vel: 0` omission, exact `1.25` ceiling with `accent: true`, `channel.groove.humanizeGain > 1.0` clamping to `1.0`, exact `0.001` lower clamp (`lead`) and `1.25` upper clamp (`acoustic_melody_29`) under `humanizeGain`, `<= 1.25` clamping after `marcato`/`arc`, and rejection of negative velocities, velocities `> 1`, and `clip.gainDb` overflow past `1.25`.

## Noted Finding

- In `rust/src/render_plan.rs`, `hash_seed` uses an unmixed base-31 polynomial hash modulo `2_147_483_647` and `unit` advances by `48271` (timing) or `69621` (gain) per event. Short channel IDs such as `lead`, `voiceA`, and `voiceB` all map below 4% of the modulus, causing systematic negative timing/gain bias rather than zero-mean jitter; nearby short IDs (`voiceA` vs. `voiceB`) differ by only 1 mod `2^31 - 1` and produce identical quantized frames. The test uses `lead` (lower half) and `acoustic_melody_29` (upper half) to exercise both clamp boundaries deterministically.

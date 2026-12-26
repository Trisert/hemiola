# Issue #8 — Blind Listening Protocol

## Scope and Principles

This protocol evaluates the perceptual quality of four original synthetic phrases built for issue #8 (`velocity`, `legato`, `sustain`, and `repeated_notes`).

Automated checks in [verify-events.mjs](./verify-events.mjs) verify **objective event export, timing, pitch, velocity/gain scaling, HMP2 articulation math, ADSR metadata, and render determinism**. They do **not** evaluate how the rendered audio sounds. Per project policy, no listening claim may be made unless a human listener (or a runtime that actually receives audio) auditions the renders.

All fixtures are original and synthetic. No private recordings or external assets are required.

## Stimuli

Each trial compares one **test** phrase against a single-variable **control** phrase at 120 BPM (48 kHz stereo PCM16 WAV):

| Trial ID | Test phrase | Control phrase | Synth preset | Acoustic preset | Primary feature under test |
|---|---|---|---|---|---|
| `velocity` | Ascending/descending D minor 9 contour (`0.18`–`0.92`, climax accented to `1.15`) bracketing `0.49` and `0.79` | Same pitches and timing at uniform `vel: 0.60` | `epiano` | `studio_upright` | Dynamic range, loudness smoothness, velocity-layer transitions |
| `legato` | Stepwise line with ≤100 ms gaps (`+10 ms` overlap), 10 ms dyad, 200 ms rest, 120 ms phrase breath at bar 2 | Identical notes with `articulation: 'natural'` | `fm_lead` | `wood_flute` | Connectedness, re-attack clicks, rest preservation, breath naturalness |
| `sustain` | Overlapping Fmaj9 → Dm9 → G entries with `attack: 0.04, decay: 0.25, sustain: 0.82, release: 0.9` and `arc: 0.16` | Same onsets/pitches, `dur: 0.4`, `sustain: 0.25, release: 0.06`, no arc | `warm_pad` | `chamber_strings` | Envelope continuity, tail smoothness, polyphonic blend, dynamic swell |
| `repeated_notes` | 1-bar `c4`/`g3` 16th+8th ostinato (`repeat: 2`) with alternating accents, crescendo, and `accent: true` turnaround | Same timing and pitches at uniform `vel: 0.65` | `epiano` | `string_bass` | Timing tightness, accent clarity, machine-gun/retriggering artifacts |

## Rendering the Blind Pack

Write outputs to an isolated directory **outside** the repository (never commit generated WAVs or sealed keys).

```sh
export HEMIOLA_ROOT="$PWD"
export TMPDIR="$(mktemp -d "$HOME/.cache/hem8.XXXXXXXX")"
export SB_DAEMON_SOCK="$TMPDIR/d.sock"
export HEMIOLA_SAMPLES="$TMPDIR/samples"
mkdir -p "$HEMIOLA_SAMPLES"

OUT="$TMPDIR/pack-synth"
HEM_BIN="${HEM_BIN:-hem}" ~/.local/bin/node tests/issue-8/render-listening-pack.mjs "$OUT" --preset-mode synth
```

To prepare the embedded acoustic set as well (no external sample files needed):

```sh
OUT_ACOUSTIC="$TMPDIR/pack-acoustic"
HEM_BIN="${HEM_BIN:-hem}" ~/.local/bin/node tests/issue-8/render-listening-pack.mjs "$OUT_ACOUSTIC" --preset-mode acoustic
```

Each pack directory contains:
- Randomized opaque files `pair-<N>-<hex>-A.wav` and `pair-<N>-<hex>-B.wav`
- `blind-sheet.json` (trial order, question, filenames — safe to show the listener)
- `sealed-key.json` (role mapping, SHA-256 hashes, `hem render` and `hem analyze` reports — **do not open until all ratings are saved**)

## Playback Preparation

1. Record the playback chain: OS, audio interface/headphones/speakers, DAC sample rate, output bit depth, room/noise floor, and player software.
2. **Loudness-match** each pair (`A` and `B`) to the same integrated LUFS (or RMS within ±0.5 dB) using a non-dynamic linear gain trim before listening. Do **not** normalize peak-only, apply EQ, or add limiting during auditioning.
3. Add or maintain at least **2 seconds of silence pre-roll** before playback so DAC wake-up or abrupt preview starts do not mask attack transients.
4. Audition each pair in three modes:
   - **Stereo** (primary evaluation)
   - **Mono fold-down** (check for phase cancellation or comb filtering on overlaps/sustains)
   - **Optional lossy encode** (e.g., AAC/Opus at target bitrate) only if distribution encoding is in scope
5. Keep trial order fixed to the randomized `blind-sheet.json` order. Listeners may replay `A` and `B` freely, switching seamlessly at matched loudness.

## Rating Rubric

For each trial in `blind-sheet.json`, the listener fills in the following **before** opening `sealed-key.json`:

1. **Preference / discrimination**: `A` / `B` / `No clear difference`
2. **Confidence**: `1` (guess) to `5` (certain)
3. **Perceptual checks** (`Pass` / `Minor issue` / `Fail` with timestamp in `mm:ss.mmm`):
   - **Velocity**: Are soft notes audible without noise-floor pumping? Are transitions across `0.49` and `0.79` (beats 1.5→2.25 and 3.75→4.5) smooth and musically scaled? Is the accented climax (beat 5.25) clean without harshness or clipping?
   - **Legato**: Do connected steps (beats 0–4 and 8–11) flow smoothly without clicks, pops, or unintended gaps? Is the 200 ms rest (beat 5.6–6.0) clearly audible as silence? Does the 120 ms breath before bar 2 (beat 7.76–8.0) feel natural rather than cut off?
   - **Sustain**: Are overlapping entries free of voice-stealing cutouts or abrupt jumps? Does the phrase swell peak smoothly around bar 1 (beat 4)? Do release tails decay naturally without zipper noise, DC clicks, or truncation?
   - **Repeated notes**: Is the 16th/8th pulse tight and even? Do alternating accents stand out clearly? On acoustic `string_bass`, do alternating takes sound natural rather than robotic or phasey?
4. **Artifact tags** (check all observed): `click/pop`, `clipping/harshness`, `dropout/truncation`, `unnatural gap`, `phase/comb`, `robotic repetition`, `tonal jump`, `other`.

## Unblinding and Reporting Template

Save listener responses first, then open `sealed-key.json`. Record:

```markdown
- Date / Commit SHA / Engine (`hem version`):
- Pack mode (`synth` | `acoustic`) and `sealed-key.json` SHA-256:
- Listener alias & playback chain:
- Automated verification result (`verify-events.mjs` command & exit status):
- Pair results:
  - Trial 1 (`<id>` / `<preset>`): picked `<A|B|none>` (`<test|control>`), confidence `<1-5>`, loudness trim `<dB>`, stereo/mono notes, timestamps:
  - Trial 2 ...
- Open defects / follow-up issues (include exact timestamp, file hash, and minimal reproducer command):
```

Do **not** summarize diagnostic metrics (RMS, peak, LUFS, chroma, onset counts) as percentages of perceived fidelity. Keep objective metrics and listener judgments in separate sections.

## Limitations

- `hem events --format json` runs through the legacy v1 bridge (`rust/src/bridge.rs`) and does **not** reflect HMP2-only `expression` transformations (`legato`, `breathMs`, `arc`); [verify-events.mjs](./verify-events.mjs) validates both bridge output and packed HMP2 events.
- Embedded acoustic presets (`studio_upright`, `wood_flute`, `chamber_strings`, `string_bass`) are finite recordings; very long sustained notes can decay before note-off.
- `expression.articulation: 'legato'` adjusts gate overlap and dynamics rather than synthesizing recorded slurred transitions.
- Synthetic listening pairs test engine mechanics in isolation; they do not substitute for full-mix evaluation with reverb, compression, and competing instruments.

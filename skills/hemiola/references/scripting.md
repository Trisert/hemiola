# Hemiola song scripting reference

## Song JSON produced by the runtime

```json
{
  "title": "My Track",
  "tempo": 120,
  "durationSec": 8,
  "events": [
    { "start": 0.0, "dur": 0.25, "freq": 110.0, "gain": 0.8, "timbre": 1, "track": "bass" }
  ]
}
```

- Times are seconds; `freq` is Hz (0 for drums); `timbre` 0..3.
- Groove: per-track `swing` (0..0.5 of an eighth step), `humanize` (seconds), `humanizeGain` (gain fraction) adjust `start`/`gain` deterministically before rendering; `.gain("0.9 0.5 ...")` gives per-event accents.
- Engine/FX per track: `attack`, `decay`, `sustain`, `release` (FM timbre 0; defaults 0, 0.62, 0.42, 0.35), `cutoff` (Hz 2-pole LP; 0 bypass), `delay` (s max 2), `delayFeedback` (0..0.9, default 0.35), `delayMix` (0..1, default 0.3; 4-tap mono echo). Fields are copied into each event JSON and packed into the 64-byte engine record.
- The engine consumes 32-byte LE records (see `docs/ABI.md`), renders mono f32 PCM at 48 kHz.

## Pattern recipes

Drums — one cycle = 4 beats:
```js
const kick = s("bd ~ bd ~ bd ~ bd ~")
const snare = s("~ ~ sd ~ ~ ~ sd ~")
const hats = s("hh*2 ~ hh*2 hh")
```

Pitched with mini-notation:
```js
const bass = note("c2 c2 g2 c2 eb2 c2 f2 d2")
const arp = note("c4 [e4 g4] c5 [g4 e4]").fast(2)
const lift = note("c4 e4 g4 c5").every(4, (p) => p.fast(2))
const wider = stack(note("c3 g3"), note("e4 b4").slow(2))
```

Euclidean rhythm:
```js
const tresillo = s("bd(3,8)")
```

Feedback/conditionals: use Strudel's pattern functions; PsycoScript closures work inside the guest (`(x) => x.rev()`), since the whole script runs inside the VM.

## Choosing timbres

| timbre | instrument | typical use |
|---|---|---|
| 0 | `audio.FmVoice` (`FmAlgo.TwoTwo`, release tail) | leads, chords, bells |
| 1 | `audio.PluckVoice` (Karplus-Strong) | bass, plucks, arps |
| 2 | `audio.CinemaDrum` (kick boom) | kick |
| 3 | `audio.ChipOsc.step_noise` + envelope | hats / noise |

## Debugging

- `hem events song.js` prints counts per track + first 5 events. Both hosts (`hem` Node and `hem` native Rust in `rust/target/release/hem`) accept identical commands.
- If `session script` fails: the response contains `error.kind` (`ParseError` or `ExecutionFailure`), `message`, `location` (`{line,column}` 1-based in your song script, or `null`) and `rolledBack: true`; the session keeps its previous source/song.
- Use `hem doctor` to verify the host: Node checks wasm engine, runtime bundle, frontend files and daemon status; native Rust compiles and renders the demo in-process.
- Silent WAV → check `timbre`, `gain > 0`, note names, and that events fall inside `durationSec`.
- Peak near 0.98 is normal (soft limiter); lower per-track `gain` if RMS is too hot.
- Rebuild browser bundle after runtime changes:
  `cd runtime && node scripts/build-guest.mjs && bun build src/browser-entry.js --bundle --target browser --format iife --outfile song-runtime.js`
- Rebuild engine after Blood changes:
  `cd engine && blood check && blood build engine.main --target wasm32-unknown-unknown --emit cdylib -o engine.wasm && node test-wasm.mjs`

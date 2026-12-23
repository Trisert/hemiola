# Hemiola patterns & mini-notation

## Mini-notation (enabled for every string)

```js
s("bd ~ bd ~ bd ~ bd ~")        // rests: ~ or -
s("hh hh ~ hh hh ~ hh hh")      // steps divide the cycle evenly
note("c4 [e4 g4] c5 [g4 e4]")   // [ ] sub-sequence
s("bd*4")                       // repeat inside cycle
s("bd(3,8)")                    // euclidean rhythm (pulses, steps)
note("c3 e3 g3").fast(2)        // speed up
stack(s("bd*4"), note("c3 e3")) // layer patterns
```

Note names: `c4` = middle C (MIDI 60), `eb2` = E-flat 2, `f#3` = F-sharp 3.
Numbers are MIDI notes (`60`, `36`). One cycle = 4 beats.

## Core combinators (from vendored `@strudel/pattern` + `controls`)

- Constructors: `pure`, `silence`, `sequence`, `slowcat`, `fastcat`, `stack`, `cat`, `timecat`, `run`
- Transforms: `fast`, `slow`, `rev`, `every`, `when`, `sometimesBy`, `early`, `late`, `ply`, `palindrome`, `jux`, `superimpose`, `layer`, `chunk`, `fastGap`
- Rhythm: `euclid`, `euclidRot`, `struct`, `mask`, `segment`, `compress`, `zoom`, `range`
- Signals: `sine`, `cosine`, `saw`, `isaw`, `tri`, `square`, `rand`, `perlin`
- Controls: `s`/`sound`, `note`/`n`, `gain`, `velocity`, `pan`, `cut`, `orbit`, `room`, `delay`, `lpf`, `hpf`, `release`, `attack`, `sustain`, `decay`, `shape`, `distort`, `crush`, `coarse`, ...

Callbacks run inside the guest, e.g. `.every(2, (p) => p.rev())`, `.sometimesBy(0.5, (p) => p.fast(2))`.

Only **timbre** (0..3), **freq/note** and **gain** are rendered by the PoC synth; other controls are accepted and ignored until more voices/effects exist.

## Examples in the repo

- `runtime/examples/demo-song.js` — main demo (kick/hat/bass/lead)
- `examples/minimal.js` — kick + bass
- `examples/ambient.js` — slow pad/shimmer
- `examples/breakbeat.js` — syncopated kick/snare/hats/bass/lead
- `examples/groove.js` — swung hats, deterministic humanize/humanizeGain, gain accents and A/B sections

Try: `hem events examples/ambient.js`, `hem render examples/breakbeat.js -o out/breakbeat.wav`, `hem analyze out/breakbeat.wav`.

## Groove & humanization

Track options (deterministic): `swing: 0.33` delays odd eighth positions (triplet swing); `humanize: 0.006` jitters event starts ±6 ms; `humanizeGain: 0.2` varies gain ±20%. Use `.gain("0.9 0.5 0.7 ...")` for accents.

Engine/FX options per track: FM envelope `attack`, `decay`, `sustain`, `release` (timbre 0; defaults 0, 0.62, 0.42, 0.35) for slow pads/stabs; `cutoff` (Hz, 2-pole low-pass, 0=off) to darken pads/plucks; `delay` (seconds), `delayFeedback` (0..0.9), `delayMix` (0..1) for 4-tap mono echoes. Example: `pad` with `attack:0.35, release:0.9, cutoff:2100, delay:0.42, delayFeedback:0.3, delayMix:0.2` in `examples/groove.js`.

## Arrangement & quality checks

- Build an arc with sections, not one loop repeated unchanged: use `slowcat`, `arrange`, `rep`, `silence`, changing gains/patterns/timbres across intro, build, climax and outro. Check that per-section RMS actually moves.
- Verify chord symbols against the literal notes (e.g. `Am9` = A C E G B; `Fmaj9` = F A C E G; `G6/9` = G B D E A). Label the voicing you actually wrote.
- Endings: the engine applies a 10 ms fade-out so the last sample is zero; still leave room for final releases or use a held final chord.
- Listen/iterate in the workspace: `hem serve 8140` then open `http://127.0.0.1:8140/?song=songs/<name>.js` (the script must live in the repo `songs/` folder), or paste it into the editor. Without `?song=` the workspace loads `runtime/examples/demo-song.js`.
- If PsychoScript says `Identifier 'x' has already been declared`, rename `x`: common names such as `signal` clash with Strudel exports in the guest scope.

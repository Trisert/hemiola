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

Try: `hem events examples/ambient.js`, `hem render examples/breakbeat.js -o out/breakbeat.wav`, `hem analyze out/breakbeat.wav`.

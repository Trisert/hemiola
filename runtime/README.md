# runtime — PsychoScript + Strudel

Browser-loadable runtime that runs a PsychoScript song script and returns timed events.

## Song script convention

The script defines `title`, `tempo`, `durationSec`, and `tracks`:

```js
const title = 'Blood on the Grid'
const tempo = 120
const durationSec = 8
const kick = s("bd ~ bd ~ bd ~ bd ~")
const bass = note("c2 c2 g2 c2 eb2 c2 f2 d2")
const tracks = [
  { name: 'kick', timbre: 2, gain: 0.95, pat: kick },
  { name: 'bass', timbre: 1, gain: 0.55, pat: bass },
]
```

`timbre`: 0=sine, 1=pluck, 2=kick, 3=hat. One Strudel cycle = 4 beats, so 120 BPM = 2 s/cycle.

## API

- Browser global `window.StrudelSongRuntime.run(source) -> Promise<Song>`
- Bun: `import { run } from './src/run.js'`

`Song` schema is in `../docs/ABI.md` (start/dur in seconds, freq Hz, gain, timbre, track).

The runtime bundles `@strudel/pattern`, patched `@strudel/mini`, and `@strudel/core/controls` and runs them inside PsychoScript (`psychoscript@0.21.0`, `globalObject: {name:'globalThis'}`, stub `performance`/`console`). Conversion from Strudel haps to JSON events runs as guest-side PsychoScript code appended to the user script.

## Build / test

```sh
cd runtime
bun install --frozen-lockfile --ignore-scripts
bun scripts/build-guest.mjs      # rebuilds src/strudel-guest-source.js from vendor/
bun run-demo.mjs                 # runs examples/demo-song.js, writes runtime/song.json
bun build src/browser-entry.js --bundle --target browser --format iife --outfile song-runtime.js
```

## Limits

- No `eval`/`Function`: the whole script is recompiled per Run (no REPL cell semantics yet).
- Host cannot call guest callbacks directly; patterns are queried inside the guest and returned as JSON.
- Single-node-pattern timbres only (no samples/effects yet).

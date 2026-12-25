# ProjectIR v1 — headless code-first projects (v2)

Hemiola is moving from the legacy `title/tempo/durationSec/tracks` Song script to a headless,
code-first project model inspired by FL Studio: channels, reusable patterns, a playlist,
automation and a fixed mixer topology, all declared in **one long PsychoScript program**.

Native v2 renders use a stereo HMP2 plan. `hem check` validates it; `hem pack project.js -o plan.hmp2` exports it. Inspect `capabilities.ignored` or add `--strict` to reject unhandled features.

## Opt-in and namespace

A script is v2 when it contains a `// @hemiola 2` directive or calls `daw.project(...)`.
Legacy v1 scripts keep working unchanged.

In v2 the 883 Strudel exports are **not** flattened into top-level scope. The only globals added
by Hemiola are:

- `daw` — ProjectIR builder (`shared/daw.js`)
- `strudel` — full vendored Strudel library (use `strudel.note(...)`, `strudel.s(...)`, ...)
- `music` — alias of `strudel`

Any other name (`signal`, `stack`, `gain`, ...) is free for your own top-level `const`s.

> v2 is currently implemented in the native Rust host (`hem`). The Node reference host still
> runs legacy v1 scripts.

## DSL quickstart

```js
// @hemiola 2
const proj = daw.project({ title: 'Night Drive', tempo: 124, bars: 32, swing: 0.08 })

proj.send('verb', { type: 'reverb', decay: 2.4, damp: 0.45 })
proj.send('echo', { type: 'delay', timeBeats: 0.75, feedback: 0.42, pingPong: true })
proj.bus('drums', { gainDb: -1.5, insert: { comp: { threshDb: -10, ratio: 3 } } })

proj.channel('kick', { synth: 'kick', bus: 'drums', gainDb: -6, groove: { humanize: 0.004 } })
proj.channel('bass', { synth: 'pluck', gainDb: -5, cutoff: 1200, groove: { swing: 0.08, humanize: 0.004 } })
proj.channel('pad', { preset: 'fm_warm_pad', gainDb: -12, attack: 0.35, release: 1.1, cutoff: 2200,
  delay: 0.42, delayFeedback: 0.3, delayMix: 0.2, sends: { verb: 0.45 } })

// pattern builders register immediately; clip accepts the builder or its name
const drums = proj.pattern('drums', { bars: 2 })
  .steps('kick', 'x...x...x...x...x...x...x...x...')
  .steps('bass', 'x.....x.....x...', { note: 'c2', dur: 0.2 })

const hook = proj.pattern('hook', { bars: 1 })
  .notes('bass', [
    { beat: 0, dur: 1.5, note: 'c2', vel: 0.9 },
    { beat: 2, dur: 0.5, note: 'eb2', vel: 0.7 },
  ])

const arp = proj.pattern('arp', { bars: 2 })
  .fromStrudel('pad', strudel.note('c4 [e4 g4] c5 [g4 e4]').gain('0.9 0.7 0.85 0.75'))

proj.clip(drums, { bar: 0, repeat: 8 })
proj.clip(hook, { bar: 0, repeat: 4 })
proj.clip(arp, { bar: 8, repeat: 2, transpose: 12, gainDb: -3 })
proj.automate('pad.cutoff', [{ bar: 0, val: 900 }, { bar: 16, val: 2600, curve: 'exp' }])
```

Helper utilities: `daw.noteToMidi('c4') === 60`, `daw.midiToFreq(69) === 440`.
`proj.pattern(...)` returns a builder (`.steps`, `.notes`, `.fromStrudel`, `.build()`).
`proj.toIR()` returns a plain JSON object (also available as `proj.ir()`).

See `examples/v2-headless.js` for a complete renderable project.

## CLI

```sh
hem plan songs/project.js     # compact plan: channels, patterns, playlist, automation, totals
hem check songs/project.js    # JSON {ok, format, ...}; exit 1 with structured errors
hem events songs/project.js   # expanded legacy events (bridge)
hem render songs/project.js -o out/project.wav
hem analyze out/project.wav
```

`hem plan`/`hem check` also accept v1 scripts and return a legacy v1 summary (`format: "v1"`).

## ProjectIR v1 JSON

```json
{
  "irVersion": 1,
  "meta": { "title": "Night Drive", "tempo": 124, "timeSig": [4, 4], "bars": 32, "durationSec": 61.935, "swing": 0.08 },
  "mixer": {
    "master": { "gainDb": 0, "ceilingDb": -1 },
    "sends": [{ "id": "verb", "type": "reverb", "params": { "decay": 2.4, "damp": 0.45 } }],
    "buses": [{ "id": "drums", "gainDb": -1.5, "pan": 0, "insert": {} }]
  },
  "channels": [
    { "id": "kick", "synth": "kick", "gainDb": -6, "pan": 0, "sends": {}, "groove": { "humanize": 0.004 }, "params": { "cutoff": 3000 } }
  ],
  "patterns": {
    "hook": { "bars": 1, "notes": [
      { "ch": "bass", "beat": 0, "dur": 1.5, "midi": 36, "freq": 0, "vel": 0.9, "accent": false }
    ] }
  },
  "playlist": [{ "pattern": "hook", "bar": 0, "repeat": 4, "transpose": 0, "gainDb": 0, "mute": false }],
  "automation": [{ "target": "pad.cutoff", "points": [{ "bar": 0, "val": 900 }, { "bar": 16, "val": 2600, "curve": "exp" }] }]
}
```

Units: 1 bar = 4 beats (4/4), `beat` is in beats from the start of the pattern, `dur` in beats,
`transpose` in semitones. `steps()` uses a 16th grid (16 chars per bar, `x`/`o`/`1` hit,
`.`/`-`/`~`/`0` rest, `beat = i * 0.25`). Notes with `midi != null` are pitched; drums use
`midi: null, freq: 0`. Unknown fields are ignored by the validator; all IDs (sends, buses,
channels, patterns) and references are checked in Rust with precise error paths.

## Compatibility event projection

`hem events`, JSON export and browser previews still use legacy v1 events in `rust/src/bridge.rs`:

- channel → one of the 4 v1 timbres via `synth`/`preset` keywords (`kick/drum`, `hat/noise`,
  `pluck/bass`, else FM); explicit `preset` names are provisional;
- `playlist` (`bar`, `repeat`, `transpose`, `gainDb`, `mute`), `patterns` notes, channel
  `params` FX (`attack/decay/sustain/release/cutoff/delay/delayFeedback/delayMix`) and `groove`
  (`swing/humanize/humanizeGain`) are applied;
- sends, buses, mixer master, clip sends and automation targets are validated and shown in
  `hem plan`, but not audible yet; automation is ignored by the bridge.

Native rendering uses HMP2 directly in stereo. `proj.bus(id, {bus, gainDb, pan, insert})` can target another bus by ID, including one declared later. Omit `bus` to route to master. The host rejects cycles and unknown parents. Each of up to 16 buses can use `insert: {cutoff: 6800, drive: 0.1, comp: {threshDb: -12, ratio: 3}}`. Shared sends tap post-fader channels before bus inserts. Native `hem check --strict` reports unsupported insert keys. For HMP2 v2 field ranges and channel ADSR/echo see `docs/ENGINE_V2.md`.


## Studio edits in the native v2 source

`daw.edit(operations)` queues changes for `daw.toIR()` after the project generators run. Studio appends one call per graphical commit. The resulting IR goes through the same validation, planning and event bridge as other v2 sources. Changes stay visible in the source returned by CLI and MCP.

- `level`: set `gainDb` on channel `ch`.
- `move`: set `bar` for playlist `index` after checking `pattern` and original bar `from`. Repeats stay attached.
- `remove`: remove a note at `index` in `pattern` after checking `ch`, `beat`, `midi` and `freq`. Studio emits removals in descending index order.
- `add`: append a complete IR `note` to `pattern`. Moving or resizing a note uses removal followed by addition.

Indices refer to the current generated arrays at that point in the operation sequence. When changing a generator, review subsequent edits: a changed target may invalidate an edit, especially with random generators. A mismatched target fails compilation. The original generator remains in the source.

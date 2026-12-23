# ProjectIR v1 — v2 headless projects

Opt in with `// @hemiola 2` or any `daw.project(...)` call. Legacy v1 (`title`/`tempo`/`durationSec`/`tracks`) keeps working unchanged.

## Namespace

Only three globals are added: `daw`, `strudel` (full vendored Strudel; use `strudel.note(...)`, `strudel.s(...)`), `music` (alias of `strudel`). Names like `signal`, `stack`, `gain` are free. v2 currently runs on the native Rust `hem` host.

## API (shared/daw.js)

- `daw.project({ title, tempo, bars, durationSec?, timeSig?, swing?, master? })` → `proj` (1 bar = 4 beats, durationSec defaults to `bars*4*60/tempo`).
- `proj.send(id, { type: 'reverb'|'delay'|'chorus', ... })`, `proj.bus(id, { gainDb?, pan?, insert? })`, `proj.channel(id, { synth?/preset?, bus?, gainDb?, pan?, sends?, groove?, ...params })`. Unknown channel opts (attack/release/cutoff/delay/...) go into `params`.
- `proj.pattern(name, { bars })` registers a pattern and returns a builder:
  - `.steps(channel, 'x...x...x...x...', { dur?, vel?, note?/midi?/freq?, accent? })`: compact string, 16 steps/bar, length exactly `bars*16`, `x/X/o/O/1` hits, `. - ~ 0` rests.
  - `.notes(channel, [{ beat, dur, note?/midi?/freq?, vel?, accent? }])`: beat/dur in beats relative to the pattern start.
  - `.fromStrudel(channel, pattern)`: converts a Strudel pattern via `queryArc(0, bars)` (note/n/gain/s supported).
- `proj.clip(patternOrName, { bar, repeat?, transpose?, gainDb?, mute? })`
- `proj.automate(target, [{ bar, val, curve?: 'linear'|'exp'|'step' }])` (sorted by bar; same target merges).
- `proj.toIR()` / `proj.ir()` returns the ProjectIR v1 JSON. Helpers: `daw.noteToMidi`, `daw.midiToFreq`.

## CLI

```sh
hem plan songs/project.js     # IR plan summary
hem check songs/project.js    # JSON {ok, format, ...} or structured errors; exit 1 on error
hem events songs/project.js   # expanded events (v1 bridge)
hem render songs/project.js -o out/project.wav
```

## Schema and current bridge limits

Full schema and examples in `docs/PROJECT_IR_V1.md`; example project in `examples/v2-headless.js`. Until engine S2: channels map to the 4 v1 timbres via `synth`/`preset` keywords; playlist/notes/channel params/groove are applied; sends/buses/master/automation are validated and shown in `hem plan` but not audible yet (automation ignored by the bridge).

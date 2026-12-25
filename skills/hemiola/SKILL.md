---
name: hemiola
description: Update or roll back Hemiola ("Aggiorna Hemiola", "update Hemiola"), verify its MCP server, compose and render songs using hem, PsychoScript, Strudel, Blood, WAV samplers, sessions and snapshots.
---

# Hemiola

## Updating on request

When asked “Aggiorna Hemiola” or “update Hemiola”, follow [the update procedure](references/update.md) immediately. Run the checks and the update, reconnect MCP and verify it. Never update during unrelated composition work. For a sampler project see [the sampler reference](references/sampler.md).

Hemiola turns a **PsychoScript** song script (Strudel patterns + mini-notation) into timed events, rendered by **Blood** (`pkg/audio` voices, wasm32 or native cdylib) at 48 kHz.

**Learn it from the tool first:** `hem guide` (topics: `start`, `scripting`, `mini`, `patterns`, `cli`, `daemon`, `mcp`, `troubleshooting`, `examples`) and `hem describe <command|topic>`. Over MCP call `hemiola_guide {topic}`. Read `references/scripting.md`, `references/patterns.md`, `references/daemon-mcp.md`, `references/project-ir.md` (v2 headless projects) when going deeper.

**Start from a scaffold, compile to check events, then render and analyze.** Never guess event counts or audio levels: return real numbers.

Use `hem version` and `hem update --check` or `engine_update_check` for status. Only after an explicit request use `hem update` or `engine_update` with `action` and `confirm:true`.

## Setup check

The default host is the **native Rust host**: `cd rust && cargo build --release --locked` (needs Rust 1.99.1 + Blood 0.0.23 on PATH) → `rust/target/release/hem`, symlinked as `hem`. No Node/npm needed at runtime; full CLI, daemon/sessions/MCP/serve.

The optional **Node host** (`bin/hem.mjs`) is the reference implementation and browser-runtime build tool: `npm --prefix runtime install && npm link`, or run `node <repo>/bin/hem.mjs`. It exposes the same `hem` CLI and JSON shapes.

Verify with `hem doctor`. Only one `hem` binary wins on PATH.

## Commands

```sh
hem doctor
hem guide [topic]
hem scaffold songs/track.js
hem events songs/track.js --format summary
hem render songs/track.js -o out/track.wav --json out/track.json
hem analyze out/track.wav
hem serve 8140                      # browser workspace at http://127.0.0.1:8140/
```

Warm daemon (Baku-style sessions; auto-starts on first session command):

```sh
hem session status
hem session script songs/track.js    # "<file|->" reads stdin with -
hem session events [--format json]
hem session snapshot save --label take1
hem session render out/taken.wav
hem session snapshot restore take1   # id or label
hem session list
hem daemon stop
```

- A failed `session script` leaves the session unchanged and returns `rolledBack: true`.
- `session render` caches PCM per revision except for sampled projects, which reload external files.
- MCP stdio server: `hem mcp` — tools `hemiola_guide`, `session_list`, `song_status`, `song_source`, `song_reset`, `song_script`, `song_events`, `song_render`, `song_snapshot_save`, `song_snapshot_list`, `song_snapshot_restore`.

## Legacy v1 song script contract

(v2 headless ProjectIR projects: see `references/project-ir.md` — `// @hemiola 2`, only `daw`/`strudel`/`music` globals, `hem plan`/`hem check`.)

The script must define four top-level `const`s: `title`, `tempo`, `durationSec`, `tracks`.

```js
const title = 'My Track'
const tempo = 120
const durationSec = 8

const kick = s("bd ~ bd ~ bd ~ bd ~")
const hat = s("hh hh ~ hh hh ~ hh hh")
const bass = note("c2 c2 g2 c2 eb2 c2 f2 d2")
const lead = note("c4 [e4 g4] c5 [g4 e4] c4 [e4 g4] [c5 e5] [d5 c5]").every(2, (x) => x.rev())

const tracks = [
  { name: 'kick', timbre: 2, gain: 0.95, pat: kick },
  { name: 'hat', timbre: 3, gain: 0.35, pat: hat },
  { name: 'bass', timbre: 1, gain: 0.55, pat: bass },
  { name: 'lead', timbre: 0, gain: 0.38, pat: lead },
]
```

- `timbre`: `0` FM/sine lead, `1` pluck/bass, `2` kick, `3` hat.
- `gain`: linear per-track multiplier (0..~1.5); per-event `.gain()` also multiplies.
- One Strudel cycle = **4 beats** → cycles queried = `durationSec * tempo / 240`.
- Mini-notation: `~` rest, `[..]` submode, `*n` repeat, `(p,s)` euclid, etc.
- Core combinators: `s`, `note`, `gain`, `sequence`, `slowcat`, `fastcat`, `stack`, `.fast`, `.slow`, `.every`, `.rev`, `.euclid`, `sine`, etc.
- Groove options per track: `swing` (0..0.5), `humanize` (seconds), `humanizeGain` (fraction) — deterministic; use `.gain("0.9 0.5 ...")` for accents. See `examples/groove.js`.
- Rest tokens `-`, `~` and empty strings produce no event.
- Repo examples: `examples/minimal.js`, `examples/ambient.js`, `examples/breakbeat.js`, `examples/groove.js`, `runtime/examples/demo-song.js`.

## Workflow

1. Read `hem guide start` and scaffold or edit a song script (`hem scaffold` or an `examples/*.js`).
2. `hem events song.js` → check title, tempo, tracks/event counts, first events. Fix script errors before rendering.
3. `hem render song.js -o out/song.wav` → inspect JSON report (events, frames, peak, rms, renderMs).
4. `hem analyze out/song.wav` → peakDb, rmsDb, duration, silentPct.
5. Iterate in small changes (one layer/pattern at a time), snapshotting takes in daemon mode (`song_snapshot_save` / `restore`).
6. Change one cause at a time; compare stats before/after (peak/RMS/silentPct) and keep the better take.
7. For visual review: `hem serve 8140` and open `http://127.0.0.1:8140/?song=songs/<name>.js` to load a saved song, or `http://127.0.0.1:8140/` for the demo and paste your script in the editor (Play needs a click; Run script recompiles).

## Pitfalls

- `timbre` selects the instrument; drums ignore `freq`. `note()` values must be valid numbers or note names (`c4`, `eb2`, `f#3`).
- `durationSec` clips events; bars longer than duration are cut at export.
- PsychoScript is a strict JS subset: no `eval`/`new Function`, no `import`/`export`, no `new` on plain functions, no host timers; write plain JS with top-level `const` and return values via the song contract.
- Scripts are recompiled whole on every Run — no REPL cell semantics.
- Keep arrangements alive: contrast sections, add fills/stops, use accents + swing/humanize on drums/plucks, and give chord symbols the exact notes you play (see `references/patterns.md`).
- Engine sample rate is fixed at **48000 Hz**; `audio.SR` voices require it.
- Legacy v1 uses four voices. Native v2 projects support PCM16 WAV sampling and mixer effects on DSP 2.3.
- Dependencies: native host needs Rust 1.99.1 + Blood 0.0.23 at build time (no Node/npm at runtime). Node host needs `npm --prefix runtime install` (psychoscript + fraction.js).

More detail: [references/scripting.md](references/scripting.md) · [references/patterns.md](references/patterns.md) · [references/daemon-mcp.md](references/daemon-mcp.md) · [references/project-ir.md](references/project-ir.md)
- Native MCP: check `engine_info.compatible` before composing. Preserve old sessions on mismatch.
  Discover presets via `instrument_list` and `instrument_describe {name}`. Use
  `song_validate {source,strict:true}` before `song_script`, then `song_analyze {path}`
  on the rendered PCM16 WAV. These tools require the updated native host.

## Efficient iteration

- Start with `song_status` or `song_events {format:"summary"}`. Request full event JSON only for note-level diagnostics, and filter locally before sending results to the model. For a known preset use `instrument_describe`; avoid re-listing the catalog on every turn.
- When the client supports scripting, keep `song_source` in a local variable, apply a targeted edit once, validate strictly, and pass the same string to `song_script` with the original `rev`. Return just the changed passage, diagnostics, revision and metrics to the model. Never drop validation or revision guards to save tokens.
- Reuse the session for mix analysis. A sampled project reopens external assets on render. Avoid sequential identical bounces; compare saved WAVs instead. Keep independent agents on separate sessions and bound their requested output.

### Native 2.7: compact edits and incremental rendering

For an existing session, prefer `song_inspect {name,view:"summary"}` or `view:"channels",channel:"solo"` (v2). Use `view:"events",bar:8,bars:2,channel:"solo"` for note onsets, zero-based bars, or `view:"source",find:"channel('solo'",limit:5` for numbered source lines. Paginate with `offset:next` (default 12, max 64). Apply `song_patch {name,rev,sourceHash,edits:[{find:"gainDb:-5,pan:0.06",replace:"gainDb:-4,pan:0.06"}]}`. Use the revision and hash just inspected. All 1–16 replacements must be unique and disjoint in the original. The daemon validates strictly before commit. Refresh on conflicts. Use `song_validate` and `song_script` for whole replacements or new sessions.

`sampleCache` reports reused/built sampled channels, decoded sample hits and resident payload bytes for that daemon. External content is reread and hashed. DSP 2.8: check `cached` for a complete PCM hit and `premasterReused` for static master-only edits. A change to a channel, bus or automation remixes the project. Native limits: 256 channels, 128 buses, 1024 synthesis voices and 65536 events. Sampled projects above 32 million logical frames use sparse 4096-frame pages (64 million allocated frames maximum); prefer sparse phrases, and check `song_validate` before applying long dense arrangements. Older engines retain their 16-channel limit.

### Native 2.9 electronic controls

Check `engine_info` before using these features. Up to 900 seconds per native v2 project. For `va_pad` or `acid_bass`, `unison:{voices:5,detuneCents:12,spread:0.7}` expands into physical voices with separate stem indices. Use `filterMode:'bandpass'` (also lowpass/highpass), `autoPan:{rateHz:1,depth:0.6}` and `sidechain:{source:'key',depth:0.9,release:0.2}` with a separate active internal key channel, pre-fader. Muted or stem-excluded keys do not trigger. `p.automateCurve('tone.cutoff',{bar:0,val:300},{bar:1,val:3000},[300,2900],16)` creates a cubic value curve in 16 linear segments. Validate expanded channel, event and automation budgets before applying.

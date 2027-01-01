---
name: hemiola
description: Update or roll back Hemiola ("Aggiorna Hemiola", "update Hemiola"), verify its MCP server, compose and render songs using hem, PsychoScript, Strudel, Blood, WAV samplers, sessions and snapshots.
---

# Hemiola

## Updating on request

When asked “Aggiorna Hemiola” or “update Hemiola”, follow [the update procedure](references/update.md) immediately. Run the checks and the update, reconnect MCP and verify it. Never update during unrelated composition work. For a sampler project see [the sampler reference](references/sampler.md).

Hemiola is a headless **ProjectIR + nativePatternVersion: 1** music engine on Rust, rendered by **Blood** (`pkg/audio` + acoustic samples, HMP2 v1/v2) at 48 kHz. There is no browser frontend or legacy v1 Strudel engine in the active host.

**Learn it from the tool first:** `hem guide` (topics: `start`, `scripting`, `mini`, `patterns`, `cli`, `daemon`, `mcp`, `troubleshooting`, `examples`) and `hem describe <command|topic>`. Over MCP call `hemiola_guide {topic}`. Start from [references/cookbook.md](references/cookbook.md) for copy-ready orchestral, native AST and electronic templates; read `references/project-ir.md`, `references/daemon-mcp.md`, and `docs/native-patterns.md` when going deeper.

**Start from a scaffold, compile to check events, then render and analyze.** Never guess event counts or audio levels: return real numbers.

Use `hem version` and `hem update --check` or `engine_update_check` for status. Only after an explicit request use `hem update` or `engine_update` with `action` and `confirm:true`.

## Setup check

The default host is the **native Rust host**: `cd rust && cargo build --release --locked` (needs Rust 1.99.1 + Blood 0.0.30 on PATH) → `rust/target/release/hem`, symlinked as `hem`. No Node/npm needed at runtime; full CLI, daemon/sessions/MCP/serve.

Use Bun 1.5.0 for development tools and browser builds. Run `(cd runtime && bun install --frozen-lockfile --ignore-scripts)` from the repository root.

Verify with `hem doctor`. Only one `hem` binary wins on PATH.

## Commands

```sh
hem doctor
hem guide [topic]
hem scaffold songs/track.js
hem events songs/track.js --format summary
hem render songs/track.js -o out/track.wav --json out/track.json
hem analyze out/track.wav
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

## Project contract (start from `references/cookbook.md`)

Always author songs with `daw.project(...)` (channels, patterns, playlist clips, automation). Never invent Strudel top-level helpers (`s`, `slowcat`, `sequence`, `stack`, `const tracks`).

```js
const proj = daw.project({ title: 'My Track', tempo: 120, bars: 8 })
proj.send('hall', { type: 'reverb', decay: 2.4, wet: 0.25 })
proj.channel('kick', { preset: 'kick', gainDb: -3 })
proj.channel('bass', { preset: 'sub_bass', pan: -0.1, gainDb: -6 })
proj.channel('lead', { preset: 'lead', pan: 0.25, gainDb: -6, sends: { hall: 0.35 } })
proj.pattern('k', { bars: 1 }).steps('kick', 'x...x...x...x...')
proj.clip('k', { bar: 0, repeat: 8 })
```

- Start from [references/cookbook.md](references/cookbook.md) for copy-ready orchestral, native AST (`pattern.native(expr)`), and electronic templates.
- Keep `steps` string length equal to `bars * 16`, and note beats local (`0 <= beat < bars * 4`).
- Spread channels L/R (`pan` in `-1..1`) so `stereoCorrelation` stays musical (avoid mono-center mixes near `0.98`).
- Use `proj.automate(...)` for smooth crescendos/filters across sections.
- Repo example: `examples/v2-headless.js`.

## Workflow

1. Read [references/cookbook.md](references/cookbook.md) and choose the closest template (or `hem scaffold`).
2. `song_validate {source, strict:true}` (MCP) or `hem check project.js --strict` (CLI) → fix both `errors` and `warnings` (unused patterns, notes with `beat >= bars * 4`, expanded HMP2 gain `0..1.25`).
3. `song_script` + `song_render` (MCP) or `hem render project.js -o out/song.wav` (CLI).
4. `hem analyze out/song.wav --sections 4` → inspect loudness, true peak, clipping, stereo correlation, and per-section RMS arc.
5. Iterate one layer/change at a time, snapshotting takes (`song_snapshot_save` / `restore`).

## Pitfalls

- PsychoScript is a strict JS subset: no `eval`/`new Function`, no `import`/`export`, no `new` on plain functions, no host timers; scripts are recompiled whole on every run.
- Engine sample rate is fixed at **48000 Hz**.
- Keep expanded event gain `vel * 10^(clipGainDb/20) * (accent ? 1.25 : 1) <= 1.25`.
- Never use `s()`, `note()`, `slowcat()`, `sequence()`, `stack()`, `timbre: 0..3`, or `const tracks = [...]` — those do not exist in this engine.
- Dependencies: native host needs Rust 1.99.1 + Blood 0.0.30 at build time (no Node/npm at runtime).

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

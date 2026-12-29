//! In-tool guide (generated from lib/guide.mjs; do not edit by hand).

const TOPIC_ORDER: [&str; 9] = [
    "start",
    "scripting",
    "mini",
    "patterns",
    "cli",
    "daemon",
    "mcp",
    "troubleshooting",
    "examples",
];

const GUIDE_START: &str = r##"# Hemiola — start

Hemiola is a headless music engine: ProjectIR + nativePatternVersion: 1 (Rust) rendered by the Blood DSP engine (HMP2 v1/v2, 48 kHz). No browser frontend or legacy Strudel v1 engine is used.

## 60-second workflow
1. hem doctor
2. hem scaffold songs/my-track.js        # copies the native project example
3. edit songs/my-track.js
4. hem check songs/my-track.js --strict  # errors + warnings (unused patterns, beat >= bars*4)
5. hem render songs/my-track.js -o out/my-track.wav
6. hem analyze out/my-track.wav          # loudness, true peak, crest, clipping, correlation

The native Rust host runs without a JavaScript runtime installed.

## Project contract (ProjectIR v1 / nativePatternVersion: 1)
const proj = daw.project({ title: 'My Track', tempo: 120, bars: 4 })
proj.channel('kick', { preset: 'kick', gainDb: -3 })
proj.channel('bass', { preset: 'sub_bass', gainDb: -6 })
proj.pattern('beat', { bars: 1 }).steps('kick', 'x...x...x...x...')
proj.clip('beat', { bar: 0, repeat: 4 })

Use instrument_list / instrument_describe (MCP) to discover all 16 base synths, 96 variations and 7 acoustic instruments.

## Learn more
hem guide scripting | mini | patterns | cli | daemon | mcp | troubleshooting | examples
hem describe render   (or check, plan, session, song_script, ...)
More docs: skills/hemiola/SKILL.md, docs/native-patterns.md, docs/PROJECT_IR_V1.md"##;

const GUIDE_SCRIPTING: &str = r##"# Scripting contract (ProjectIR + nativePatternVersion: 1)

Every project script calls `daw.project({ title, tempo, bars, swing? })` and builds channels, patterns, playlist clips and automation.
All globals are clean (only `daw`, `strudel`, `music` are injected).

## Core API
const proj = daw.project({ title: 'Night Drive', tempo: 120, bars: 8, swing: 0.0 })
proj.send('verb', { type: 'reverb', decay: 2.4, wet: 0.25 })
proj.bus('strings', { gainDb: -1.5, insert: { cutoff: 9000 } })
proj.channel('cello', { preset: 'chamber_strings', bus: 'strings', pan: -0.35, gainDb: -3, sends: { verb: 0.45 } })
proj.channel('horn',  { preset: 'forest_horn', pan: 0.25, gainDb: -2, sends: { verb: 0.4 } })
proj.pattern('theme', { bars: 2 }).notes('horn', [
  { beat: 0, dur: 2, note: 'd4', vel: 0.85 },
  { beat: 2, dur: 2, note: 'a4', vel: 0.9 },
])
proj.pattern('pulse', { bars: 1 }).native({
  kind: 'seq',
  items: [
    { kind: 'atom', ch: 'cello', note: 'd2', vel: 0.7 },
    { kind: 'rest' },
  ],
})
proj.clip('theme', { bar: 0, repeat: 4 })
proj.clip('pulse', { bar: 0, repeat: 8 })
proj.automate('strings.gainDb', [{ bar: 0, val: -6 }, { bar: 6, val: 0, curve: 'linear' }])

## Rules & headroom
- Pattern note beats are **local to the pattern**: keep `0 <= beat < bars * 4`.
- HMP2 expanded event gain `vel * 10^(gainDb/20) * (accent ? 1.25 : 1.0)` must stay in `0..=1.25`.
- Always pan orchestral/layered channels across L/R (`pan` in `-1..1`) and add automation curves for dynamic arcs.
- Check with `hem check <file> --strict` (surfaces both errors and warnings for unused patterns / out-of-range beats).
- Copy-ready templates: `skills/hemiola/references/cookbook.md`.

PsychoScript is a strict JS subset:
- no eval / new Function / import / export / timers / DOM
- no new on plain functions (classes only)
- scripts are recompiled whole on every run

## Phase-preserving .s16le processing vs HSP1
Phase-preserving mode (`params.sampler: { spectral: 'file.s16le', floor?, cutoffHz? }`) processes
supplied headerless mono 48 kHz signed PCM16 little-endian audio through a 2048-point STFT
(hop 256 = N/8, periodic Hann windows, squared overlap sum 3.0 with pre/post-roll).
It requires source audio and is NOT independent instrumental synthesis.

- Path: relative regular file under sampleRoot (normal components only; no traversal, absolute paths,
  or symlinks; bare ".s16le" rejected by loader).
- Limits: non-empty even byte length, max 64,000,000 bytes (32,000,000 mono frames), and 64,000,000
  cumulative output frames across all spectral channels (.s16le and .hsp).
- Allowed keys (unknown keys like side, noise, width, tilt, gain are rejected):
  - spectral: required relative .s16le path
  - floor: default 0.2, range 0..10 (Wiener-like gate p / (p + floor); 0 bypasses gating)
  - cutoffHz: default 11200, range 100..24000 (1 / sqrt(1 + (f / cutoffHz)^16); 0 is rejected by
    validation; 24000 Hz still attenuates Nyquist by 1/sqrt(2), ~-3 dB)
- Trigger & gain: requires exactly one untuned (tune: 0) C4 event (261.62558 Hz +/- 0.05 Hz).
  Linear gain comes from that event's gain (vel * clipGain * accent in 0..1.25, optionally adjusted
  by groove.humanizeGain), not from sampler.gain. Event frame sets start offset; output length is
  min(assetFrames, eventFrames, projectFrames - start). synthMix is forced to 0.
- HSP1 (.hsp) distinction: HSP1 is additive resynthesis of tracked sinusoidal partials (up to 48/row,
  max 24 MiB / 25,165,824 bytes, max 90,000 rows) and 8 stochastic residual envelopes with NO
  waveform data. Keys: spectral, side (left|right), noise (0..2, default 0.6), width (0..1, default
  0.65), tilt (-3..3, default 0).
- song_validate and song_script pack v2 plans and check the files, keys, ranges, paths and
  triggers. song_render reloads assets, so changing a file can invalidate a previously valid session.

## Arrangement & QA
- Vary sections (slowcat/arrange/rep/silence) and use different gains/patterns across the arc; avoid repeating one loop unchanged for the whole track.
- Make chord names match the actual notes (e.g. Am9 needs G and B, not only A C E B).
- Verify with hem analyze per-section RMS/peak/silentPct; renders apply a 10 ms fade-out so the WAV ends at zero.
- Listen/iterate in the browser workspace: hem serve 8140 then http://127.0.0.1:8140/?song=songs/<name>.js (or paste the script in the editor)."##;

const GUIDE_MINI: &str = r##"# Mini-notation

Strings passed to s(), note(), sound() etc. are parsed as Strudel mini-notation.

  s("bd ~ bd ~ bd ~ bd ~")      rests with ~ (or -)
  s("hh hh ~ hh hh ~ hh hh")    steps split the cycle evenly
  note("c4 [e4 g4] c5 [g4 e4]") sub-sequences inside [ ]
  s("bd*4")                     repeat in the cycle
  s("bd(3,8)")                  euclidean rhythm (pulses, steps)
  note("c3 e3 g3").fast(2)      speed up
  stack(s("bd*4"), note("c3 e3")) layer patterns

Notes: c4 = middle C (MIDI 60), eb2 = E-flat 2, f#3 = F-sharp 3.
Rest tokens produce no event. One cycle = 4 beats."##;

const GUIDE_PATTERNS: &str = r##"# Patterns & combinators

Core functions/controls from Strudel:
- pattern constructors: pure, silence, sequence, slowcat, fastcat, stack, cat, timecat, run
- transforms: fast, slow, rev, every, when, sometimesBy, early, late, ply, palindrome, jux, superimpose, layer, chunk, fastGap
- rhythm: euclid, euclidRot, struct, mask, segment, compress, zoom, range
- signals: sine, cosine, saw, isaw, tri, square, rand, perlin
- controls: s/sound, note/n, gain, velocity, pan, cut, orbit, room, delay, lpf, hpf, release, attack, sustain, decay, shape, distort, crush, coarse, ...

Examples:
  const kick = s("bd ~ bd ~")
  const bass = note("c2 c2 g2 c2").slow(2)
  const lead = note("c4 [e4 g4] c5 [g4 e4]").every(2, (x) => x.rev())
  const poly = stack(note("c3 g3"), note("e4 b4").slow(2))
  const cond = s("bd sd").sometimesBy(0.5, (p) => p.fast(2))

Not every Strudel control affects the PoC synth: only timbre (0..3), freq/note, gain are
heard; other controls are accepted and ignored until more voices/effects are added."##;

const GUIDE_CLI: &str = r##"# CLI reference

hem render <song.js> [-o out.wav] [--json song.json] [--sr 48000] [--quiet]
  Compiles the song, renders through the Blood engine (native or wasm per host), writes 16-bit WAV at 48 kHz (mono v1, stereo native v2).
  Native v2: hem check <project.js> --strict rejects ignored features; hem plan lists capabilities.
  hem pack <project.js> -o plan.hmp2 exports the render plan. hem render accepts --strict,
  --stem N (zero-based channel index) and --allow-silence. Browser previews use the v1 bridge.
  Prints a JSON report: title, tempo, durationSec, events, tracks, sampleRate, frames,
  compileMs, renderMs, peak, rms, peakDb, rmsDb, silentPct, wav, wavBytes.

hem events <song.js> [--format summary|json]
  summary: title/tempo/durationSec/events/tracks counts/first 5 events.
  json: full Song JSON (v2 scripts are expanded through the temporary v1 bridge).

hem plan <song.js>              v2 ProjectIR: channels/patterns/playlist/automation/totals (v1 summary fallback).
hem check <song.js>             JSON validation {ok, format, ...}; exit 1 with structured errors on failure.

hem scaffold <out.js>           Copy the demo song to <out.js>.
hem analyze <file.wav>          PCM16 WAV stats: channels, sampleRate, frames, durationSec, peak, rms, peakDb, rmsDb, silentPct.
hem doctor                      Check engine, guest runtime and demo compile/render.
hem serve [port]                Static browser workspace (default 8140); /?song=songs/<name>.js loads a saved song, otherwise the demo.
hem guide [topic]               This guide (topics: start, scripting, mini, patterns, cli, daemon, mcp, troubleshooting, examples).
hem describe <name>             Details for a command/topic (render, events, session, song_script, ...).
hem daemon start|stop|status
hem session status|source|reset|events|render|script|snapshot|list [--name default]
hem mcp                         Start the stdio MCP server (auto-starts the daemon).

Run hem help for a command summary."##;

const GUIDE_DAEMON: &str = r##"# Daemon, sessions, snapshots

The warm daemon holds sessions, compiled songs and cached PCM over a Unix socket.
Socket path: $SB_DAEMON_SOCK or $TMPDIR/hemiola-<uid>.sock (0600). Auto-starts on first use.

Session fields: name (default), title, tempo, durationSec, events, tracks, rev,
sourceHash, sourceBytes, compileMs, updatedAt, snapshots.

Commands:
  hem daemon start|stop|status
  hem session status [--name N]
  hem session source [--name N]
  hem session reset [--name N]
  hem session script <file|-> [--name N]     compile before commit; failure => rolledBack:true, session unchanged
  hem session events [--format summary|json] [--name N]
  hem session render <out.wav> [--name N] [--stem N]   native v2 caches by revision and stem
  hem session snapshot save [--label L] [--name N] -> id s1, s2, ...
  hem session snapshot list [--name N]
  hem session snapshot restore <id|label> [--name N]
  hem session list

RPC methods mirror the CLI: session.status, session.script, session.events,
session.render, session.snapshot.save/list/restore, session.source, session.reset, daemon.stop."##;

const GUIDE_MCP: &str = r##"# MCP server

Command: hem mcp (stdio, newline-delimited JSON-RPC 2.0). The daemon auto-starts.

Tools:
- session_list {} -> warm sessions
- engine_info {} -> local capabilities (including phasePreserving .s16le format, gain/floor/cutoff limits, source requirement, and HSP1 distinction) + daemon ping compatibility
- song_validate {source, strict?} -> compile and validate the plan and its assets without mutating sessions
- sampleCache.spectral reports loads, assetHits, built/reused planes, transforms, transformHits,
  loadMs, renderMs and residentBytes. Counters reset per daemon request; the 64 MiB transform
  cache skips larger segments and stores at most 64 entries.
- song_status {name?} -> current song/session status + snapshots
- song_source {name?} -> current PsychoScript source
- song_inspect {name?, view?: summary|channels|events|source, channel?, bar?, bars?, find?, limit?, offset?} -> compact revision and selection (bars from 0)
- song_patch {name?, rev, sourceHash?, edits:[{find,replace}]} -> atomic literal edits, strict validation, sampleCache stats
- song_reset {name?} -> reset session to demo song
- song_script {source, name?} -> compile & apply script; failed compile returns isError with kind/message/location/rolledBack
- song_events {name?, format?: "summary"|"json"} -> compiled events
- song_render {out, name?} -> render current session to WAV (48 kHz) + stats
- song_snapshot_save {label?, name?} -> save source+song snapshot, returns id
- song_snapshot_list {name?}
- song_snapshot_restore {id|label, name?}
- hemiola_guide {topic?} -> this guide

OpenCode config (~/.config/opencode/opencode.json, under mcp.servers):
  "hemiola": { "type": "local", "command": ["hem", "mcp"], "cwd": "~", "pool": true }

Typical agent loop via MCP:
  song_script {source} -> song_status -> song_render {out:"/abs/out/song.wav"} ->
  check stats -> song_snapshot_save {label:"take1"} -> tweak -> song_script -> render -> restore if worse."##;

const GUIDE_TROUBLESHOOTING: &str = r##"# Troubleshooting

- Validation / compile error: run `hem check project.js --strict` to get structured JSON errors and warnings (unused patterns, notes with `beat >= bars * 4`, HMP2 gain > 1.25).
- Failed `session script` in daemon mode leaves the session unchanged (`rolledBack: true`).
- Sample rate errors: engine requires 48000 Hz.
- CLI not found: build with `PATH="$HOME/.blood/toolchains/v0.0.23:$PATH" cargo build --release --locked --manifest-path rust/Cargo.toml`.
- Daemon stale/socket: `hem daemon status`; `hem daemon stop`; retry.
- Silent WAV: verify at least one pattern is clipped into `playlist`, channels are not muted, and notes fall inside `[0, bars * 4)`."##;

const GUIDE_EXAMPLES: &str = r##"# Example song (examples/v2-headless.js)

Ready-to-run native project: `examples/v2-headless.js`.
Copy-ready templates (orchestral, electronic, native AST): `skills/hemiola/references/cookbook.md`.
Other reference files in `examples/`: `minimal.js`, `ambient.js`, `breakbeat.js`, `groove.js`.

Quick check:
  hem check examples/v2-headless.js --strict
  hem render examples/v2-headless.js -o out/demo.wav
  hem analyze out/demo.wav --sections 5"##;

fn topic_text(key: &str) -> Option<&'static str> {
    match key {
        "start" => Some(GUIDE_START),
        "scripting" => Some(GUIDE_SCRIPTING),
        "mini" => Some(GUIDE_MINI),
        "patterns" => Some(GUIDE_PATTERNS),
        "cli" => Some(GUIDE_CLI),
        "daemon" => Some(GUIDE_DAEMON),
        "mcp" => Some(GUIDE_MCP),
        "troubleshooting" => Some(GUIDE_TROUBLESHOOTING),
        "examples" => Some(GUIDE_EXAMPLES),
        _ => None,
    }
}

fn alias_target(key: &str) -> Option<&'static str> {
    match key {
        "song" => Some("scripting"),
        "script" => Some("scripting"),
        "notes" => Some("mini"),
        "notation" => Some("mini"),
        "pattern" => Some("patterns"),
        "session" => Some("daemon"),
        "snapshots" => Some("daemon"),
        "snapshot" => Some("daemon"),
        "tool" => Some("mcp"),
        "tools" => Some("mcp"),
        "help" => Some("start"),
        "render" => Some("cli"),
        "events" => Some("cli"),
        "analyze" => Some("cli"),
        "scaffold" => Some("cli"),
        "doctor" => Some("cli"),
        "serve" => Some("cli"),
        "plan" => Some("cli"),
        "check" => Some("cli"),
        "song_script" => Some("mcp"),
        "song_inspect" => Some("mcp"),
        "song_patch" => Some("mcp"),
        "song_render" => Some("mcp"),
        "song_status" => Some("mcp"),
        "song_events" => Some("mcp"),
        "song_snapshot_save" => Some("mcp"),
        "song_snapshot_restore" => Some("mcp"),
        "song_snapshot_list" => Some("mcp"),
        "session_list" => Some("mcp"),
        _ => None,
    }
}

fn guide_overview() -> String {
    let lines = TOPIC_ORDER
        .iter()
        .map(|t| format!("  hem guide {t}"))
        .collect::<Vec<_>>()
        .join("\n");
    format!(
        "Hemiola in-tool guide. Topics:\n{lines}\n\nUse: hem guide <topic>   or   hem describe <command|topic>\nMCP: hemiola_guide {{topic?}}"
    )
}

pub fn guide_for(topic: Option<&str>) -> String {
    let Some(raw) = topic else {
        return guide_overview();
    };
    if raw.is_empty() {
        return guide_overview();
    }
    let key = raw.trim().to_lowercase();
    if let Some(text) = topic_text(&key) {
        return text.to_string();
    }
    if let Some(target) = alias_target(&key) {
        if let Some(text) = topic_text(target) {
            return text.to_string();
        }
    }
    format!("Unknown topic: {raw}\n\n{}", guide_overview())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overview_lists_all_topics_and_usage() {
        let overview = guide_for(None);
        for t in TOPIC_ORDER {
            assert!(
                overview.contains(&format!("hem guide {t}")),
                "overview missing topic {t}"
            );
        }
        assert!(overview.contains("hem guide <topic>"));
        assert!(overview.contains("hem describe <command|topic>"));
        assert!(overview.contains("MCP: hemiola_guide {topic?}"));
        assert_eq!(guide_for(Some("")), overview);
    }

    #[test]
    fn each_topic_has_heading() {
        let cases = [
            ("start", "# Hemiola — start"),
            ("scripting", "# Scripting contract"),
            ("mini", "# Mini-notation"),
            ("patterns", "# Patterns & combinators"),
            ("cli", "# CLI reference"),
            ("daemon", "# Daemon, sessions, snapshots"),
            ("mcp", "# MCP server"),
            ("troubleshooting", "# Troubleshooting"),
            ("examples", "# Example song"),
        ];
        for (topic, heading) in cases {
            let text = guide_for(Some(topic));
            assert!(text.starts_with(heading), "bad heading for {topic}: {text}");
            assert_ne!(text, guide_for(None));
        }
        assert!(guide_for(Some("start")).contains("native Rust host"));
        let ex = guide_for(Some("examples"));
        assert!(ex.contains("minimal.js"));
        assert!(ex.contains("ambient.js"));
        assert!(ex.contains("breakbeat.js"));
    }

    #[test]
    fn aliases_resolve_to_topics() {
        let cases = [
            ("song", "scripting"),
            ("script", "scripting"),
            ("notes", "mini"),
            ("notation", "mini"),
            ("pattern", "patterns"),
            ("session", "daemon"),
            ("snapshots", "daemon"),
            ("snapshot", "daemon"),
            ("tool", "mcp"),
            ("tools", "mcp"),
            ("help", "start"),
            ("render", "cli"),
            ("events", "cli"),
            ("analyze", "cli"),
            ("scaffold", "cli"),
            ("doctor", "cli"),
            ("serve", "cli"),
            ("song_script", "mcp"),
            ("song_inspect", "mcp"),
            ("song_patch", "mcp"),
            ("song_render", "mcp"),
            ("song_status", "mcp"),
            ("song_events", "mcp"),
            ("song_snapshot_save", "mcp"),
            ("song_snapshot_restore", "mcp"),
            ("song_snapshot_list", "mcp"),
            ("session_list", "mcp"),
        ];
        for (alias, target) in cases {
            assert_eq!(guide_for(Some(alias)), guide_for(Some(target)), "alias {alias}");
        }
        assert_eq!(guide_for(Some("  Scripting  ")), guide_for(Some("scripting")));
        assert_eq!(guide_for(Some("SONG")), guide_for(Some("scripting")));
    }

    #[test]
    fn unknown_topic_keeps_original_and_appends_overview() {
        let out = guide_for(Some("bogus"));
        assert_eq!(out, format!("Unknown topic: bogus\n\n{}", guide_for(None)));
        let blank = guide_for(Some("   "));
        assert!(blank.starts_with("Unknown topic:    \n\n"));
    }

    #[test]
    fn guide_documents_phase_preserving_s16le_and_hsp1() {
        let scripting = guide_for(Some("scripting"));
        for needle in [
            ".s16le",
            "mono 48 kHz",
            "requires source audio",
            "NOT independent instrumental synthesis",
            "floor: default 0.2, range 0..10",
            "cutoffHz: default 11200, range 100..24000",
            "0..1.25",
            "64,000,000",
            "HSP1 (.hsp)",
            "NO",
            "25,165,824",
            "song_validate",
        ] {
            assert!(
                scripting.contains(needle),
                "scripting guide missing {needle}"
            );
        }
        let mcp = guide_for(Some("mcp"));
        assert!(mcp.contains("engine_info"));
        assert!(mcp.contains("phasePreserving"));
        assert!(mcp.contains(".s16le"));
        assert!(mcp.contains("HSP1"));
    }
}

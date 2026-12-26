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

Hemiola turns a PsychoScript song script (Strudel patterns + mini-notation) into timed events and renders them through the Blood pkg/audio engine at 48 kHz.

## 60-second workflow
1. hem doctor
2. hem scaffold songs/my-track.js        # copies the demo song
3. edit songs/my-track.js
4. hem events songs/my-track.js          # check title/tempo/tracks/event counts
5. hem render songs/my-track.js -o out/my-track.wav
6. hem analyze out/my-track.wav          # peakDb/rmsDb/duration/silentPct
7. hem serve 8140                        # workspace: http://127.0.0.1:8140/ or /?song=songs/my-track.js

No runtime dependencies are needed for the native Rust host (npm --prefix runtime install is only for the Node host).

## Song contract (required top-level consts)
const title = 'My Track'
const tempo = 120
const durationSec = 8
const tracks = [
  { name: 'kick', timbre: 2, gain: 0.95, pat: s("bd ~ bd ~ bd ~ bd ~") },
  { name: 'bass', timbre: 1, gain: 0.55, pat: note("c2 c2 g2 c2") },
]

timbre: 0 = FM/sine lead, 1 = pluck/bass, 2 = kick, 3 = hat.
One Strudel cycle = 4 beats (cycles = durationSec * tempo / 240).
Valid values: note names (c4, eb2, f#3), MIDI numbers, rest tokens (~ or -).

## Learn more
hem guide scripting | mini | patterns | cli | daemon | mcp | troubleshooting | examples
hem describe render   (or events, session, song_script, ...)
More docs: skills/hemiola/SKILL.md, skills/hemiola/references/scripting.md

Hemiola ships two hosts with identical commands: the native Rust host (default, binary `hem`, no Node runtime) and the Node reference host (`bin/hem.mjs`, alias `sb`)."##;

const GUIDE_SCRIPTING: &str = r##"# Scripting contract

The runtime appends guest-side conversion code to your source. It reads top-level consts:

- title: string
- tempo: number > 0 (BPM)
- durationSec: number > 0 (seconds; the exported WAV is exactly this long)
- tracks: array of { name: string, timbre: 0..3, gain?: number, pat: Strudel Pattern }

Each track pattern is queried with pat.queryArc(0, durationSec * tempo / 240).
Events outside durationSec are clipped. gain multiplies per-event .gain() values.
Drums use timbre 2/3 (freq ignored); pitched timbres 0/1 convert note names or MIDI to Hz.

Optional per-track groove fields (deterministic, applied to event JSON before render):
- swing: 0..0.5 — delays notes on odd eighth-note positions by that fraction of an eighth step (0.33 ~ triplet swing)
- humanize: seconds 0..0.25 — deterministic +/- timing jitter per event (e.g. 0.006 = +/-6 ms)
- humanizeGain: 0..1 — deterministic +/- gain variation (e.g. 0.15 = +/-15%)
Accents: .gain("0.9 0.5 0.7 ...") multiplies the track gain per event.

Optional per-track engine/FX fields (passed into event JSON and the 64-byte engine ABI record):
- attack, decay, sustain, release — FM (timbre 0) envelope; defaults 0, 0.62, 0.42, 0.35
- cutoff — Hz, per-event 2-pole low-pass (0 = bypass)
- delay — seconds (max 2; e.g. 0.3); delayFeedback 0..0.9 (default 0.35), delayMix 0..1 (default 0.3): 4-tap mono echo
Example: { name: 'pad', timbre: 0, gain: 0.18, attack: 0.35, release: 0.9, cutoff: 2100, delay: 0.42, delayFeedback: 0.3, delayMix: 0.2, pat: pad }

Available globals in the guest: every export of @strudel/pattern, @strudel/mini and
@strudel/core/controls (s, sound, note, n, gain, sequence, slowcat, fastcat, stack,
sine, fast, slow, every, rev, euclid, ...). Mini-notation is enabled for all strings.

PsychoScript is a strict JS subset:
- no eval / new Function / import / export / timers / DOM
- no new on plain functions (classes only)
- top-level await is available; the script runs to completion
- scripts are recompiled whole on every Run (no REPL cells)

## v2 headless projects (ProjectIR v1, native Rust host)
Use `// @hemiola 2` (or call `daw.project(...)`) to opt into the code-first project DSL:
only `daw`, `strudel`, `music` are provided as globals (no 883 Strudel top-level collisions).
const proj = daw.project({ title: 'Night Drive', tempo: 124, bars: 32, swing: 0.08 })
proj.send('verb', { type: 'reverb', decay: 2.4 })            // validated; audible in engine S2
proj.bus('drums', { gainDb: -1.5 })
proj.channel('kick', { synth: 'kick', bus: 'drums', gainDb: -6, groove: { humanize: 0.004 } })
proj.pattern('hook', { bars: 1 }).notes('bass', [{ beat: 0, dur: 1.5, note: 'c2', vel: 0.9 }])
proj.pattern('arp', { bars: 2 }).fromStrudel('pad', strudel.note('c4 [e4 g4]').gain('0.9 0.7'))
proj.clip('hook', { bar: 0, repeat: 4 })
proj.automate('pad.cutoff', [{ bar: 0, val: 900 }, { bar: 16, val: 2600, curve: 'exp' }])
Commands: hem plan <file>, hem check <file> (JSON errors with paths), hem events/render/analyze.
See examples/v2-headless.js and docs/PROJECT_IR_V1.md. v2 is Rust-host only for now; v1 stays compatible.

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

Aliases: the Node CLI provides hem and sb; the native Rust binary is also called hem with identical commands."##;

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

- Script error: check error.kind/message/location; in daemon mode the session is unchanged (rolledBack:true). Run hem events file.js to see errors locally, or hem doctor.
- Silent or weak WAV: verify timbre (0..3), gain > 0, valid note names, events inside durationSec; check hem analyze silentPct/peakDb.
- "engine: js fallback" in browser: engine.wasm missing/failed; rebuild in engine/ (blood build engine.main --target wasm32-unknown-unknown --emit cdylib -o engine.wasm).
- Runtime offline in browser: /runtime/song-runtime.js missing; rebuild with bun build src/browser-entry.js --bundle --target browser --format iife --outfile song-runtime.js.
- Sample rate errors: engine requires 48000 Hz.
- CLI not found: build the native Rust host (cd rust && cargo build --release; put rust/target/release/hem on PATH), or use the Node host (node <repo>/bin/hem.mjs ..., npm link, or symlink bin/hem.mjs to ~/.local/bin/hem).
- Daemon stale/socket: hem daemon status; hem daemon stop; retry.
- Browser audio does not start: click Play (audio context requires user gesture).
- Workspace shows demo instead of your song: open http://127.0.0.1:8140/?song=songs/<name>.js (script must be in the repo songs/ folder), or paste it into the editor.
- "Identifier 'x' has already been declared": rename x; it likely clashes with a Strudel export in the guest scope (e.g. signal)."##;

const GUIDE_EXAMPLES: &str = r##"# Example song (runtime/examples/demo-song.js)

const title = 'Blood on the Grid'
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

More examples in examples/ (minimal.js, ambient.js, breakbeat.js, groove.js — v1 FX/groove; v2-headless.js — ProjectIR v1 DSL with channels/patterns/playlist/automation).
Test any example: hem events examples/ambient.js && hem render examples/ambient.js -o out/ambient.wav && hem analyze out/ambient.wav"##;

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
    fn aliases_resolve_like_node() {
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

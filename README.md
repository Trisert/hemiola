# Hemiola

**Agent-first Strudel-style music engine on Blood + PsychoScript.**

*Hemiola* is a musical term for a 3-against-2 cross-rhythm (and carries the *hemo-* blood root): a fitting name for a live-coding pattern engine written in PsychoScript and rendered by Blood's audio DSP, with an agent-friendly CLI, warm daemon, MCP server and browser workspace in the spirit of Baku.

## Set up your agent

Paste this to your agent:

```text
Read https://github.com/Trisert/hemiola and set up Hemiola, an agent-first Strudel-style music engine on PsychoScript + Blood:
1. Install it (native Rust host — no Node/npm needed at runtime). Prefer the prebuilt tarball
   from the latest GitHub release (https://github.com/Trisert/hemiola/releases/latest) matching
   your OS/arch: Linux x86_64 -> hemiola-linux-x86_64.tar.gz, Linux arm64 -> hemiola-linux-arm64.tar.gz,
   macOS arm64 -> hemiola-macos-arm64.tar.gz. Download the tarball and its .sha256, verify the checksum,
   extract it, and link the bundled binary:
   mkdir -p ~/.local/bin && ln -sf "$PWD/hemiola-<platform>/rust/target/release/hem" ~/.local/bin/hem
   Only if there is no release or no matching asset for this platform, clone and build from source:
   git clone https://github.com/Trisert/hemiola.git && cd hemiola
   # install Rust 1.99.1 (rustup reads rust/rust-toolchain.toml) and Blood 0.0.23 on PATH
   cd rust && cargo build --release && cd ..   # builds libhem_engine.so + rust/target/release/hem
   mkdir -p ~/.local/bin && ln -sf "$PWD/rust/target/release/hem" ~/.local/bin/hem
2. Add the skill: copy skills/hemiola from the extracted release (or clone) into your agent's skills folder
   (OpenCode: ~/.config/opencode/skills/hemiola) including its references/ folder. Check that "hemiola" is
   listed in your available skills, otherwise refresh the skill list or ask the user to do so.
   Read skills/hemiola/SKILL.md and its references.
3. Connect it: use the hem CLI, or add the MCP server "hemiola" to ~/.config/opencode/opencode.json under
   mcp.servers:
   "hemiola": { "type": "local", "command": ["hem", "mcp"], "cwd": "~", "pool": true }
   (or use the absolute path ["<repo>/rust/target/release/hem", "mcp"]).
   Tools: hemiola_guide, session_list, song_status, song_source, song_reset, song_script, song_events,
   song_render, song_snapshot_save/list/restore. Native MCP also provides `engine_info`,
   `instrument_list`, `instrument_describe {name}`, `song_validate {source,strict?}` and
   `song_analyze {path}` (mono/stereo PCM16 WAV). Check `engine_info.compatible` before
   editing. If false, preserve session sources and snapshots before migrating, or launch
   both client and daemon with a fresh `SB_DAEMON_SOCK`. Native MCP refuses incompatible renders.

   Native v2 projects can use 16 base instruments and 96 variations by name.
   For custom sounds, declare `instruments` on the project:

   ```js
   // @hemiola 2
   const proj = daw.project({
     title: 'Calibration', bars: 1, tempo: 120,
     instruments: [{name: 'glass', base: 'frosted_glass_chime', params: {attack: 0.03}}]
   })
   proj.channel('keys', {preset: 'glass', brightness: 0.7})
   ```

   Channel settings override project presets, which inherit from a built-in name.
   `va_pad` now selects the analog pad (ID 7); use `warm_pad` to retain the previous FM sound.
   Browser preview still uses the legacy bridge. Use native rendering to check the sound.
   A failed song_script rolls back: session state is unchanged.
4. Check it (from the Hemiola root): hem doctor, then
   hem events runtime/examples/demo-song.js --format summary,
   hem render runtime/examples/demo-song.js -o out/demo.wav,
   hem analyze out/demo.wav.
5. Learn it from the tool: hem guide (topics: start, scripting, mini, patterns, cli, daemon, mcp,
   troubleshooting, examples), hem --help, hem describe <command|topic>. Over MCP call
   hemiola_guide {topic}. Also read skills/hemiola/SKILL.md and examples/*.js.
6. Node.js/npm are only needed for the optional Node reference host or rebuilding the browser bundle.
```

![Hemiola UI](tests/screenshot.png)

## Update Hemiola

With the current skill installed, say **“Aggiorna Hemiola”** or **“Update Hemiola”** to your agent. For a native source installation on `main`, the agent runs `hem update`, refreshes the skill, reconnects MCP and checks `engine_info`. The updater stages a separate build, tests it and preserves the previous daemon. `--check` inspects Git; `--rollback` switches the executable back. [Prerequisites, release installs, session safety and recovery](skills/hemiola/references/update.md).

DSP 2.3.1 embeds seven acoustic instruments from 105 individual CC0 recordings: upright piano, harp, strings, pizzicato double bass, glockenspiel, French horn and flute. Try `p.channel('keys', {preset:'studio_upright'})`. [Sampler guide: velocity layers, alternate takes, loops and custom WAVs](skills/hemiola/references/sampler.md).

`hem version` reports the host and DSP. MCP agents can call `engine_update_check` and, on explicit request, `engine_update` with `action: "apply"` or `"rollback"` and `confirm: true`.

## Install from a release (recommended)

Download the tarball for your OS/arch from the [latest release](https://github.com/Trisert/hemiola/releases/latest):

- Linux x86_64: `hemiola-linux-x86_64.tar.gz`
- Linux arm64: `hemiola-linux-arm64.tar.gz`
- macOS arm64: `hemiola-macos-arm64.tar.gz`

Verify the matching `.sha256`, extract the archive, and put the bundled binary on `PATH`:

```sh
sha256sum -c hemiola-linux-x86_64.tar.gz.sha256
tar xzf hemiola-linux-x86_64.tar.gz
mkdir -p ~/.local/bin
ln -sf "$PWD/hemiola-linux-x86_64/rust/target/release/hem" ~/.local/bin/hem
```

The tarball includes the runtime, skill, web workspace and examples, so no Rust or Blood installation is needed.
Use the extracted directory as the Hemiola root (or set `HEMIOLA_ROOT` to it if you copy the binary elsewhere).

## Build from source (native Rust host)

Requirements: **Rust 1.99.1** (pinned by `rust/rust-toolchain.toml`; rustup selects it automatically once installed) and **Blood 0.0.23** on PATH (matching `engine/package.lock`). `build.rs` fetches the locked Blood `audio` package and builds the native engine automatically. **No Node.js or npm is needed at runtime.**

```sh
git clone https://github.com/Trisert/hemiola.git
cd hemiola

# 1. build the native host (libhem_engine.so + rust/target/release/hem)
cd rust && cargo build --release && cd ..

# 2. put `hem` on PATH
mkdir -p ~/.local/bin
ln -sf "$PWD/rust/target/release/hem" ~/.local/bin/hem

# 3. install the agent skill (OpenCode)
mkdir -p ~/.config/opencode/skills
cp -r skills/hemiola ~/.config/opencode/skills/hemiola

# 4. verify + first render
hem doctor
hem scaffold songs/demo.js
hem events songs/demo.js --format summary
hem render songs/demo.js -o out/demo.wav --json out/demo.json
hem analyze out/demo.wav

# 5. browser workspace
hem serve 8140                            # open http://127.0.0.1:8140/?song=songs/demo.js for a saved song, or / for the demo
```

### Optional: Node host (reference + browser-runtime build tool)

Hemiola also ships a Node implementation exposing the same `hem` CLI (alias `sb`), commands and JSON shapes. It is not required for normal use; you need it only as a reference or to rebuild the browser runtime.

```sh
npm --prefix runtime install              # psychoscript + fraction.js
npm link                                  # puts `hem` (and `sb`) on PATH; or symlink bin/hem.mjs
```

Only one `hem` can win on PATH; pick either the native binary (`rust/target/release/hem`) or the Node link. Node is also used by the test suite.

**Optional rebuild tools:** **Blood 0.0.23** (engine wasm) and **Bun** (browser runtime bundle). `engine.wasm`, `song-runtime.js` and the vendored runtime are committed, so a normal install does not need them.

```sh
# rebuild engine wasm (uses Blood pkg/audio; blood pkg fetch installs the locked audio package)
cd engine && blood pkg fetch && blood check && blood build engine.main --target wasm32-unknown-unknown --emit cdylib -o engine.wasm && node test-wasm.mjs

# rebuild runtime guest + browser bundle
cd runtime && node scripts/build-guest.mjs && node run-demo.mjs && bun build src/browser-entry.js --bundle --target browser --format iife --outfile song-runtime.js

# tests
cd .. && node tests/cli.mjs && node tests/daemon-mcp.mjs && node tests/e2e.mjs && node tests/rust-host.mjs
```

## What works

A **PsychoScript** song script using **Strudel** pattern combinators and real **mini-notation** → JSON events → **Blood** synth (native cdylib in the Rust host, wasm32 in the browser) → 48 kHz PCM (mono for legacy scripts, stereo for native HMP2 projects) → either:

- **browser workspace** (minimal dark UI): Pattern/Song transport, playlist, step sequencer, piano roll, mixer, channel controls and WAV export. Running a script replaces the current arrangement. Visual edits stay in memory and do not rewrite the script. Open `/?song=songs/<name>.js` to load a saved song (the default `/` loads the demo; scripts can also be pasted into the editor);
- **headless CLI render** (`hem render`) → WAV + JSON report;
- **warm daemon + MCP** (`hem daemon`, `hem session`, `hem mcp`): sessions, snapshots/rollback, cached PCM renders, agent tools.

## Layout

- `engine/` — Blood synth package (`engine.blood`) using `pkg/audio` voices (FM lead, PluckVoice bass, CinemaDrum kick, ChipOsc hat), built to `engine.wasm` (~38 KB, zero imports, 48 kHz), `test-wasm.mjs`, `ABI.md`
- `runtime/` — PsychoScript + vendored Strudel (`@strudel/pattern`, patched `@strudel/mini`, `controls.mjs`), `src/run.js`, browser bundle `song-runtime.js`, `examples/demo-song.js`, `run-demo.mjs`
- `web/` — static browser frontend (`index.html`, `style.css`, `app.js`), minimal dark theme: warm monochrome palette, Inter + IBM Plex Mono (`web/assets/fonts/`), hairline borders, restrained semantic accents
- `bin/hem.mjs` — agent-first CLI (`hem`, alias `sb`): `render|events|scaffold|analyze|doctor|serve|guide|describe|daemon|session|mcp`
- `rust/` — **native Rust host**: `hem` embeds the Rust `psychoscript` crate (like Baku) and links the Blood native engine cdylib; full CLI, daemon/sessions/snapshots, MCP stdio server and static serve — see `rust/README.md`
- `lib/guide.mjs` — in-tool guide source for `hem guide`/`hemiola_guide`; `rust/scripts/gen-guide.mjs` generates `rust/src/guide.rs` so both hosts return identical guide text
- `daemon/` — warm daemon (Unix socket NDJSON RPC, sessions, snapshots, rollback, PCM cache) + stdio MCP server; see `daemon/README.md`
- `examples/` — extra song scripts (`minimal.js`, `ambient.js`, `breakbeat.js`, `groove.js`, `v2-headless.js`)
- `spikes/` — `mini-ps/` mini-notation PsychoScript patch + report; `audio-wasm/` Blood `pkg/audio` wasm32 spike
- `skills/hemiola/` — agent skill (`SKILL.md` + `references/scripting.md`, `patterns.md`, `daemon-mcp.md`)
- `tests/` — browser E2E (`e2e.mjs`), CLI E2E (`cli.mjs`), daemon+MCP E2E (`daemon-mcp.mjs`), screenshot, demo WAV
- `shared/` — `converter.js` (single-source legacy v1 converter) and `daw.js` (ProjectIR v1 DSL builder)
- `docs/ABI.md` — contracts between runtime, engine and UI; `docs/PROJECT_IR_V1.md` — v2 IR/DSL; `docs/ENGINE_V2.md` — stereo/mixer engine design

## Agent CLI

```sh
hem doctor
hem guide [topic]            # start, scripting, mini, patterns, cli, daemon, mcp, troubleshooting, examples
hem describe render          # details for a command or topic
hem scaffold songs/my-track.js
hem events songs/my-track.js --format summary
hem plan songs/my-track.js   # v2 ProjectIR plan (v1 summary fallback)
hem check songs/my-track.js  # JSON validation, exit 1 with structured errors
hem render songs/my-track.js -o out/my-track.wav --json out/my-track.json
hem analyze out/my-track.wav
```

### Headless v2 projects (ProjectIR v1)

The new code-first project DSL is headless (native Rust host): `// @hemiola 2`, only `daw`, `strudel`, `music` globals (no 883 Strudel top-level collisions), channels / patterns / playlist / automation / mixer. `hem plan` + `hem check` inspect and validate; `hem render` uses a native stereo HMP2 plan (`docs/PROJECT_IR_V1.md`, `examples/v2-headless.js`, engine design in `docs/ENGINE_V2.md`). Legacy v1 scripts remain compatible; the standalone browser editor accepts v1 scripts. Native shared sessions support both formats.

```sh
hem check examples/v2-headless.js
hem pack examples/v2-headless.js -o out/plan.hmp2
hem render examples/v2-headless.js -o out/master.wav
hem render examples/v2-headless.js --stem 0 -o out/channel-0.wav
hem analyze out/master.wav
```

Inspect `capabilities.ignored` before rendering. Add `--strict` to `check`, `plan`, `pack` or `render` to reject projects with ignored controls. Channel indices are zero-based in declaration order. Stems include their own effect returns and bypass master compression; summing them need not reproduce the processed master. The output is interleaved stereo PCM16 at 48 kHz. A silent master fails by default; `--allow-silence` accepts it. The optional `--json` file contains legacy event data for inspection; use `pack` for the stereo plan. These commands require the current native build; the v0.1.0 release predates HMP2.

Native sessions accept `hem session render out/kick.wav --stem 0 --name demo`. For conditional writes, use `--rev N` and/or `--source-hash HASH` on `session script` and `session snapshot restore`, with the values from `session status`. MCP accepts `rev`, `sourceHash` and `stem` on the corresponding tools. A revision change invalidates cached PCM. Each session caches its latest stem or master. Session storage is memory-only; snapshot labels must be unique and cannot resemble IDs such as `s2`.

The mixer supports up to 16 nested stereo buses and shared reverb, delay and chorus returns. Route a channel or bus to one parent using `bus: 'id'`. Omit the parent for the master. Forward references work; cycles and dangling references fail validation. Bus inserts run in order: low-pass `cutoff` (Hz), `drive` (0–1), stereo-linked `comp: {threshDb, ratio}`, then gain and stereo balance. Channel sends are post-fader, before bus processing. Per-channel `attack`, `decay`, `sustain`, `release`, `delay` (seconds), `delayFeedback` and `delayMix` are supported; the shared delay accepts `cutoff`. Plans using these features automatically select HMP2 version 2. Legacy plans remain readable. `hem analyze` reads mono/stereo PCM16 WAV in blocks and reports gated integrated loudness, estimated 4× true peak, DC, clipping, crest and correlation. These measurements have not been independently certified.



### Studio: work on the same revision as an agent

Use a current native build for both `hem serve` and the daemon. If an older daemon is running, save any session sources you need before restarting it. The original v0.1.0 binaries predate this feature.

```sh
# Use an isolated name for the example; this replaces that session's current source.
hem session script examples/v2-headless.js --name studio-demo
hem serve 8140
# Open http://127.0.0.1:8140/?session=studio-demo
```

![Shared Studio session](tests/shared-studio.png)

The URL printed by `hem serve` opens `?session=default`. Use the same session name and daemon socket for CLI, MCP and Studio. A visible tab checks for updates every 1.5 seconds. The daemon keeps the compiled events, original source and validated ProjectIR together. Play and WAV export use the last applied events, rendered by Blood WASM in the browser. The browser preview still uses the mono bridge and does not process buses, sends or automation; inspect them under **Project details**.

- **Script** accepts v1 and v2. V1 shows a read-only grid in shared mode. For v2, edit steps, notes and channel levels or drag a clip with its repeats. Use the script for structural changes. **Apply** appends graphical edits as `daw.edit([...])` to the source, then compiles and commits the draft. The agent can read it with `song_source`. A failed compile leaves the previous revision intact.
- If another client updates your revision while you edit, use **Save .js** to download the draft including graphical edits, then **Reload** and reconcile your changes. No automatic merge occurs. Save a **Snapshot** before larger changes. **Restore** changes the shared session for everyone. Sessions and snapshots live in daemon memory; download source before shutting it down.
- `/` and `/?song=…` retain the standalone workspace. **Open session** opens a separate tab without uploading local edits. Node's static reference server only supports standalone editing.

Run `HEM_STUDIO_BIN=./rust/target/release/hem node tests/e2e.mjs` with Chromium to test both modes against a temporary daemon socket.

### Warm daemon, sessions and MCP (Baku-style)

```sh
hem daemon start
hem session status
hem session script songs/my-track.js
hem session snapshot save --label take1
hem session render out/my-track.wav
hem session snapshot restore take1
hem daemon stop
hem mcp                 # stdio MCP server (tools: hemiola_guide, song_script, song_render, ...)
```

A failed `session script` never mutates the session (`rolledBack: true`). See `daemon/README.md` for MCP tool list and OpenCode config.

## Writing songs

A script defines `title`, `tempo`, `durationSec`, `tracks`:

```js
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
```

- `timbre`: 0 = FM/sine lead, 1 = pluck/bass, 2 = kick, 3 = hat.
- One Strudel cycle = 4 beats (120 BPM = 2 s/cycle).
- Mini-notation and Strudel core combinators/controls are supported.
- Optional per-track groove (deterministic, part of the Song JSON): `swing` (0..0.5 fraction of an eighth step; 0.33 ≈ triplet swing), `humanize` (0..0.25 s timing jitter), `humanizeGain` (0..1 gain variation). Use `.gain("0.9 0.5 ...")` for per-event accents.
- Optional per-track engine/FX: FM envelope `attack`, `decay`, `sustain`, `release`; `cutoff` (Hz 2-pole low-pass); mono echo `delay` (s), `delayFeedback` (0..0.9), `delayMix` (0..1). Engine ABI uses 64-byte records; browser/CLI/native share the same event JSON.
- Native v2 supports PCM16 WAV sampling; MIDI remains unavailable; scripts are recompiled whole on every Run.
- More examples: `examples/minimal.js`, `examples/ambient.js`, `examples/breakbeat.js`, `examples/groove.js` (swing/humanize/accents + A/B sections).

## Teaching agents

Hemiola is built to be learned from the tool, not only from the README:

1. **README agent prompt** (top of this file) — install deps, skill, MCP, check, learn.
2. **Skill** — `skills/hemiola/SKILL.md` (installed at `~/.config/opencode/skills/hemiola/`) with `references/scripting.md`, `references/patterns.md`, `references/daemon-mcp.md`.
3. **In-tool guide** — `hem guide [topic]` and `hem describe <command|topic>`; over MCP `hemiola_guide {topic}` works without shell access.
4. **Examples** — `runtime/examples/demo-song.js` + `examples/*.js`; `hem scaffold` gives a working starting point.
5. **Self-check loop** — `hem doctor` → `hem events` → `hem render` → `hem analyze`; daemon snapshots/rollback make iteration safe for agents.

## Native Rust host

`rust/` is the full native host following Baku's architecture — Rust binary `hem` + embedded `psychoscript` crate + Blood native engine (no Node at runtime):

```sh
cd rust
cargo build --release          # needs Rust 1.99.1, Blood 0.0.23 on PATH (build.rs builds libhem_engine.so)
./target/release/hem doctor
./target/release/hem events ../runtime/examples/demo-song.js --format summary
./target/release/hem render ../runtime/examples/demo-song.js -o ../out/demo-rs.wav
./target/release/hem guide
./target/release/hem serve 8140
# daemon/sessions/MCP have parity with the Node CLI:
./target/release/hem session status
./target/release/hem mcp
cd .. && node tests/rust-host.mjs   # parity + daemon + MCP + serve E2E (uses rust/target/debug/hem)
```

Full parity with the Node CLI: `events`, `render`, `analyze`, `scaffold`, `guide`, `describe`, `serve`, `doctor`, `daemon`, `session` (status/source/reset/events/script/render/snapshot), and `mcp` (18 native tools). Demo Song JSON matches the Node runtime exactly (124 events); native vs wasm PCM differs by at most 1 LSB on 98/384000 samples. The Node CLI (`bin/hem.mjs`, aliases `hem`/`sb`) remains as reference and browser-runtime build tool; see `rust/README.md`.

## Verified

- `engine/test-wasm.mjs`: 2 s / 28 events at 48 kHz, peak 0.802, deterministic, finite.
- `runtime/run-demo.mjs` + `scripts/render.mjs`: 124 events, 4 tracks, wasm render ~211 ms, peak 0.931, RMS 0.223, 768 KB WAV (384000 frames @ 48 kHz).
- `tests/e2e.mjs`: Chromium headless — `wasmReady=true`, `runtimeReady=true`, `engineMode=wasm`, mini-notation 124 events, editor rerun, Play advances transport, AudioContext running, meter active, error path clean.
- `tests/cli.mjs`: doctor → scaffold → events → render → analyze — **CLI PASSED**.
- `tests/daemon-mcp.mjs`: auto-start, warm session, apply, failed rollback, snapshot restore, cached render, MCP initialize/tools/list/tools/call — **DAEMON + MCP PASSED**.
- `tests/rust-host.mjs`: Rust host full parity — 124 events identical to Node runtime, groove/swing/humanize parity (189 events, deterministic, identical Node/Rust), native render 384000 frames @ 48 kHz peak 0.9307, 10 ms end fade, guide/describe/analyze/scaffold, guide text identical to Node, user-relative errors, sha256 sourceHash, silent-render failure, daemon start/stop shapes + autostart race, MCP 18 tools, static serve + `/songs/` route, Node serve hardening — **RUST HOST PASSED**; `cargo test --lib` 34 tests passed.
- `spikes/mini-ps/run.mjs`: mini-notation in PsychoScript works.
- `spikes/audio-wasm/test-wasm.mjs`: Blood `pkg/audio` compiles to wasm32 with zero imports.

## License

**AGPL-3.0-or-later** — see `LICENSE` and `THIRD_PARTY_NOTICES.md` (Strudel is AGPL-3.0-or-later; fonts are SIL OFL 1.1).

DSP 2.4 also loads local SoundFont 2 banks. Discover patches with `soundfont_list` and use `sampler:{sf2:'Chamber.sf2',bank:1,program:0}`. See the [sampler guide](skills/hemiola/references/sampler.md) for export and playback limits.

DSP 2.5 adds optional channel `expression` to native v2 projects: articulation, phrase dynamics, breathing gaps and delayed sampled vibrato. See the [performance controls](skills/hemiola/references/sampler.md#channel-expression-native-25-v2-projects).

DSP 2.6 uses Blood 0.0.23 for [SFZ region import and sampled-channel convolution](skills/hemiola/references/sampler.md#sfz-and-convolution-native-26). See [audio integration notes](docs/BLOOD_AUDIO.md) for boundaries and verification.

DSP 2.7 adds MCP `song_inspect` and `song_patch` for bounded, revision-checked edits. The serialized daemon keeps up to 128 MiB of sampled channel data after effects and 32 MiB of decoded WAV/embedded PCM payloads (LRU, separate from the final-mix cache). It fingerprints content, events and playback settings with BLAKE3, including external banks and IRs. Sample files are reread, so missing files still fail. See [agent examples](skills/hemiola/SKILL.md#native-27-compact-edits-and-incremental-rendering).

### Native DSP 2.8

The Rust/Blood host accepts 1–256 channels, up to 128 stereo buses and 65,536 events. The shared synthesis pool grows from 64 to 1,024 slots; further triggers steal voices. Sessions previously exceeding 64 voices may sound different. Realtime playback capacity depends on the machine. Browser and Node compatibility hosts keep their existing limits.

Sampled channels use 4,096-frame pages. Plain WAV, embedded and SFZ resampling can run on up to four CPU threads. SF2, sampled vibrato and convolution still use contiguous temporary channel buffers. The final Blood mix stays serial. This is sparse in-memory storage, not continuous disk streaming. Limits per project: 32 million decoded WAV frames, 64 million allocated sample-page frames (including in-flight pages), 192 million WAV playback steps, 256 MiB SF2 input. Concurrent preparation can require more pages than the final compressed result.

HMP2 keeps the original v1/v2 layout and flag 0x04 for up to 32 million dense plane frames. Larger native plans require DSP 2.8: mutually exclusive flag 0x08 selects a channel-major table of little-endian absolute u32 offsets, `channels × ceil(frames/4096)` entries. Zero means silence; populated pages contain 4,096 mono f32 samples including final padding. Offsets must advance contiguously or reference a prior aligned page. The total payload is bounded to 256,000,000 bytes. Do not send extended plans to older engines.

Daemon renders compare the packed plan and requested stem before reusing a complete WAV mix. Static master-only edits can reuse one stereo pre-master (64 MiB maximum, separate from the 128 MiB final PCM cache and sample caches). `premasterReused` reports that path. Changes upstream of mastering, including automation, rebuild the mix; unaffected sample pages can still be reused. Files are revalidated on each render.

### Native DSP 2.9 — electronic controls

Native v2 supports up to 900 seconds at 48 kHz. Event, automation, sampler and memory budgets still apply. Use `song_validate` in strict mode with the target engine before rendering. Older hosts lack the new channel flags.

- `unison:{voices:5,detuneCents:12,spread:0.7}` expands `va_pad` or `acid_bass` saws to 2–9 channels. Outer offsets are 0–100 cents and 0–1 pan units. Gain scales by 1/√N. Clones count toward physical channel, note and automation limits. The first voice retains its index; extra voices are appended. Stem indices select individual physical voices. Session event summaries describe the logical score.
- `sidechain:{source:'key',depth:0.9,release:0.2}` ducks gain from the previous frame of a separate internal channel before inserts and fader. Attack is about 4 ms; release is 0.005–5 seconds, depth 0–1. Use a low fader for a silent trigger. Muted or stem-excluded keys produce no trigger. An unison key selects only its first physical voice. No external hardware input is opened.
- `filterMode:'lowpass'|'bandpass'|'highpass'` uses the resonant channel filter. `autoPan:{rateHz:1,depth:0.6}` adds sinusoidal stereo motion at 0.01–20 Hz and depth 0–1.
- `p.automateCurve('tone.cutoff',{bar:0,val:300},{bar:1,val:3000},[300,2900],16)` samples a cubic Bézier in value space over linear time, with 2–256 segments (default 32). Points count toward the automation budget.

Run `node --test tests/electronic.mjs` with a release build for deterministic signal checks and duration boundary tests.

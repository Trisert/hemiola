# Hemiola

**Agent-first Strudel-style music engine on Blood + PsychoScript.**

*Hemiola* is a musical term for a 3-against-2 cross-rhythm (and carries the *hemo-* blood root): a fitting name for a live-coding pattern engine written in PsychoScript and rendered by Blood's audio DSP, with an agent-friendly CLI, warm daemon, MCP server and browser workspace in the spirit of Baku.

![Hemiola UI](tests/screenshot.png)

## What works

A **PsychoScript** song script using **Strudel** pattern combinators and real **mini-notation** → JSON events → **Blood** synth compiled to **wasm32** → mono PCM at 48 kHz → either:

- **browser workspace** (minimal OpenCode-inspired dark UI): transport, arrangement/piano-roll timeline, editable script pane, waveform, level meter, AudioContext playback;
- **headless CLI render** (`hem render`) → WAV + JSON report;
- **warm daemon + MCP** (`hem daemon`, `hem session`, `hem mcp`): sessions, snapshots/rollback, cached PCM renders, agent tools.

## Layout

- `engine/` — Blood synth package (`engine.blood`) using `pkg/audio` voices (FM lead, PluckVoice bass, CinemaDrum kick, ChipOsc hat), built to `engine.wasm` (~38 KB, zero imports, 48 kHz), `test-wasm.mjs`, `ABI.md`
- `runtime/` — PsychoScript + vendored Strudel (`@strudel/pattern`, patched `@strudel/mini`, `controls.mjs`), `src/run.js`, browser bundle `song-runtime.js`, `examples/demo-song.js`, `run-demo.mjs`
- `web/` — static browser frontend (`index.html`, `style.css`, `app.js`), minimal OpenCode (Rune) inspired theme: warm monochrome dark palette, Inter + IBM Plex Mono (`web/assets/fonts/`), hairline borders, restrained semantic accents
- `bin/hem.mjs` — agent-first CLI (`hem`, alias `sb`): `render|events|scaffold|analyze|doctor|serve|daemon|session|mcp`
- `daemon/` — warm daemon (Unix socket NDJSON RPC, sessions, snapshots, rollback, PCM cache) + stdio MCP server; see `daemon/README.md`
- `spikes/` — `mini-ps/` mini-notation PsychoScript patch + report; `audio-wasm/` Blood `pkg/audio` wasm32 spike
- `skills/hemiola/` — agent skill (also installable into OpenCode skills)
- `tests/` — browser E2E (`e2e.mjs`), CLI E2E (`cli.mjs`), daemon+MCP E2E (`daemon-mcp.mjs`), screenshot, demo WAV
- `docs/ABI.md` — contracts between runtime, engine and UI

## Manual install

Requirements: **Node.js ≥ 24**, **npm**, a browser (Chrome/Chromium/Firefox/Safari for the workspace). **Blood 0.0.19+** and **Bun** are only needed to rebuild the engine/wasm and browser bundle from source (`engine.wasm`, `song-runtime.js` and the vendored runtime are committed).

```sh
git clone https://github.com/Trisert/hemiola.git
cd hemiola

# 1. runtime dependencies (psychoscript + fraction.js)
npm --prefix runtime install

# 2. put the `hem` CLI on PATH (either one)
npm link                                  # from repo root -> `hem` (and `sb`)
# or: ln -s "$PWD/bin/hem.mjs" ~/.local/bin/hem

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
hem serve 8140                            # open http://127.0.0.1:8140/
```

Rebuild from source / run the test suite (needs Blood 0.0.19+ and Bun):

```sh
cd engine && blood check && blood build engine.main --target wasm32-unknown-unknown --emit cdylib -o engine.wasm && node test-wasm.mjs
cd ../runtime && node scripts/build-guest.mjs && node run-demo.mjs && bun build src/browser-entry.js --bundle --target browser --format iife --outfile song-runtime.js
cd .. && node tests/cli.mjs && node tests/daemon-mcp.mjs && node tests/e2e.mjs
```

## Set up your agent

Paste this to your agent:

```text
Read https://github.com/Trisert/hemiola and set up Hemiola, an agent-first Strudel-style music engine on PsychoScript + Blood:
1. Clone it and install the runtime + CLI:
   git clone https://github.com/Trisert/hemiola.git && cd hemiola
   npm --prefix runtime install
   npm link    # or: ln -s "$PWD/bin/hem.mjs" ~/.local/bin/hem
2. Add the skill: copy skills/hemiola into your agent's skills folder (OpenCode: ~/.config/opencode/skills/hemiola)
   and confirm "hemiola" is listed in the available skills. Read skills/hemiola/SKILL.md and
   skills/hemiola/references/scripting.md before writing songs.
3. Connect the MCP server (OpenCode ~/.config/opencode/opencode.json, under mcp.servers):
   "hemiola": { "type": "local", "command": ["node", "<repo>/bin/hem.mjs", "mcp"], "pool": true }
   Tools: song_script, song_status, song_events, song_render, song_snapshot_save/list/restore, session_list.
   The warm daemon starts automatically on first use.
4. Check it: hem doctor, then
   hem events runtime/examples/demo-song.js --format summary,
   hem render runtime/examples/demo-song.js -o out/demo.wav,
   hem analyze out/demo.wav.
5. Use it: scaffold a song (hem scaffold songs/my-track.js), edit the PsychoScript script
   (title, tempo, durationSec, tracks with timbre 0..3 and Strudel mini-notation patterns),
   check events, render to WAV, analyze; or run hem serve 8140 for the browser workspace.
   Use hem session script / snapshot / restore for iterative takes, and song_render via MCP.
```

## Agent CLI

```sh
hem doctor
hem scaffold songs/my-track.js
hem events songs/my-track.js --format summary
hem render songs/my-track.js -o out/my-track.wav --json out/my-track.json
hem analyze out/my-track.wav
```

### Warm daemon, sessions and MCP (Baku-style)

```sh
hem daemon start
hem session status
hem session script songs/my-track.js
hem session snapshot save --label take1
hem session render out/my-track.wav
hem session snapshot restore take1
hem daemon stop
hem mcp                 # stdio MCP server (tools: song_script, song_render, ...)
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
- No samples/effects/MIDI yet; scripts are recompiled whole on every Run.

## Skill

`skills/hemiola/SKILL.md` teaches an agent to compose, render and iterate on Hemiola songs (installed locally at `~/.config/opencode/skills/hemiola/`).

## Verified

- `engine/test-wasm.mjs`: 2 s / 28 events at 48 kHz, peak 0.802, deterministic, finite.
- `runtime/run-demo.mjs` + `scripts/render.mjs`: 124 events, 4 tracks, wasm render ~211 ms, peak 0.931, RMS 0.223, 768 KB WAV (384000 frames @ 48 kHz).
- `tests/e2e.mjs`: Chromium headless — `wasmReady=true`, `runtimeReady=true`, `engineMode=wasm`, mini-notation 124 events, editor rerun, Play advances transport, AudioContext running, meter active, error path clean.
- `tests/cli.mjs`: doctor → scaffold → events → render → analyze — **CLI PASSED**.
- `tests/daemon-mcp.mjs`: auto-start, warm session, apply, failed rollback, snapshot restore, cached render, MCP initialize/tools/list (10 tools)/tools/call — **DAEMON + MCP PASSED**.
- `spikes/mini-ps/run.mjs`: mini-notation in PsychoScript works.
- `spikes/audio-wasm/test-wasm.mjs`: Blood `pkg/audio` compiles to wasm32 with zero imports.

## License

**AGPL-3.0-or-later** — see `LICENSE` and `THIRD_PARTY_NOTICES.md` (Strudel is AGPL-3.0-or-later; fonts are SIL OFL 1.1).

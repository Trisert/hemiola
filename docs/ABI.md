# Strudel-Blood PoC contracts

## 1. Runtime (PsychoScript + Strudel) -> UI

Browser global: `window.StrudelSongRuntime`
`await StrudelSongRuntime.run(sourceText, opts?) -> Song`

```json
{
  "title": "Demo Song",
  "tempo": 120,
  "durationSec": 8,
  "events": [
    { "start": 0.0, "dur": 0.25, "freq": 110.0, "gain": 0.8, "timbre": 2, "track": "kick" }
  ]
}
```

- `start`, `dur`: seconds, >= 0
- `freq`: Hz
- `gain`: 0..1 (linear)
- `timbre`: integer 0=sine, 1=pluck, 2=kick, 3=hat/noise
- `track`: short lane name used only by the UI

Errors: throw Error with a readable message (UI shows it).

## 2. Engine (Blood -> wasm32-unknown-unknown)

Module: `engine/engine.wasm`, loaded with `WebAssembly.instantiateStreaming` or bytes.
All exported functions use wasm32 C ABI.

Exports required (implemented in `engine/ABI.md`):
- `memory`
- `render_events(eventsPtr, eventsBytes, outPtr, outSamples, sampleRate) -> u32` (wasm params: ptr, len, ptr, len, sr; 0 = ok; **sampleRate must be 48000** because pkg/audio voices use fixed 48 kHz)
- allocator: standard Blood exports `blood_alloc(size, align) -> ptr` / `blood_free(ptr, size)`.

Event binary record: 64 bytes little-endian
- 0: `start_frame` u32
- 4: `length_frames` u32 (>=1)
- 8: `freq_hz` f32
- 12: `gain` f32
- 16: `timbre` u32 (0=sine,1=pluck,2=kick,3=hat)
- 20: `seed` u32 (reserved = 0)
- 24: `attack` f32 (FM timbre 0; default 0.0 s)
- 28: `decay` f32 (FM; default 0.62)
- 32: `sustain` f32 (FM; default 0.42)
- 36: `release` f32 (FM; default 0.35 s)
- 40: `cutoff` f32 (per-event 2-pole low-pass Hz; 0 = bypass)
- 44: `delay_time` f32 (per-event echo seconds, 0 = bypass, max 2)
- 48: `delay_feedback` f32 (0..0.9; default 0.35)
- 52: `delay_mix` f32 (0..1 first echo level; default 0.3)
- 56..63: reserved f32 x2 = 0

`render_events` returns 2 if `eventsBytes` is not a multiple of 64, 3 if sample rate != 48000.

Output: mono f32 PCM, `outSamples` frames, peak below 1.0 (soft clip/limiter).
Deterministic (seeded LCG for noise), no imports required beyond memory, no filesystem.
`call __wasm_call_ctors()` once after instantiate if exported.

## 3. Web app

Files served from `web/` plus:
- `/engine.wasm` -> `engine/engine.wasm` (optional: frontend has JS fallback synth if unavailable)
- `/runtime/song-runtime.js` -> browser IIFE bundle exposing `window.StrudelSongRuntime`
- `/runtime/examples/demo-song.js` -> default PS source shown in editor

Flow: editor source -> `StrudelSongRuntime.run(source)` -> Song -> timeline/pianoroll lanes -> convert events seconds->frames -> wasm `render_events` -> Float32Array -> AudioBuffer -> loop play with playhead; waveform + meters; transport play/pause/stop, tempo shown; dark FL-Studio-like layout (transport, browser, arrangement/timeline, script pane).

## Render tail

`render_events` applies a 10 ms linear fade-out over the final frames so a release tail clipped by `durationSec` ends at zero (no click at EOF). The fade is part of both the wasm and native engine builds.


## Stereo project render (HMP2)

See [HMP2 layout and limits](../docs/ENGINE_V2.md). Native `render_project(const uint8_t *plan, size_t bytes, float *out, size_t floats, uint32_t sample_rate, int32_t stem)` returns a `uint32_t` status. Use 48000 Hz, `stem = -1` for the master or a zero-based channel index. `floats` must equal twice the frame count; output is LR interleaved. Check `blood_last_trap_code()` on the calling thread immediately after either native export, even on status 0. WASM callers must refresh views after a memory growth. The mono ABI above remains available.

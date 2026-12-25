# engine — Blood wasm ABI (implemented)

Engine voices come from Blood `pkg/audio` (48 kHz):
- timbre 0 (sine/lead/pad): `audio.FmVoice` (`FmAlgo.TwoTwo`, per-event ADSR attack/decay/sustain/release, release tail)
- timbre 1 (pluck/bass): `audio.PluckVoice` (Karplus-Strong)
- timbre 2 (kick): `audio.CinemaDrum`
- timbre 3 (hat): `audio.ChipOsc.step_noise` + envelope

Build:

```sh
cd engine
blood check
blood build engine.main --target wasm32-unknown-unknown --emit cdylib -o engine.wasm
node test-wasm.mjs
```

Result: `engine/engine.wasm` (~38 KB), **zero imports**, exports:

- `memory`
- `__wasm_call_ctors()` — call once after instantiate if present
- `blood_alloc(size, align) -> ptr` (standard Blood wasm allocator; use align 16, 0 on failure)
- `blood_free(ptr, size)`
- `render_events(eventsPtr, eventsBytes, outPtr, outSamples, sampleRate) -> u32`

`render_events` signature in wasm params is `(i32 ptr, i32 len, i32 ptr, i32 len, i32 sr)` because Blood slice params pass `(ptr, size_t)` pairs; return 0 = ok, 1 = invalid sample rate, 2 = eventsBytes not multiple of 64, 3 = sampleRate != 48000.

**Sample rate is fixed at 48000 Hz** because `pkg/audio` voices (`PluckVoice`, `CinemaDrum`, `PolyBlepOsc`, …) use `audio.SR = 48000`.

- Input: `eventsBytes` bytes of 64-byte little-endian event records (see `docs/ABI.md`): timing, freq, gain, timbre, FM ADSR envelope, per-event 2-pole low-pass cutoff, and 4-tap feedback echo (delay time/feedback/mix).
- Output: `outSamples` mono f32 frames at 48 kHz, soft-limited to ±0.98, with a 10 ms end fade-out.
- Deterministic; no imports/filesystem/allocations in the render loop (PluckVoice allocates its ring once per event).

Self-test `node test-wasm.mjs`: renders 2 s / 28 events at 48 kHz, peak ~0.80, deterministic across runs, finite samples, writes `engine/test-out.wav`.


## Stereo project render (HMP2)

See [HMP2 layout and limits](../docs/ENGINE_V2.md). Native `render_project(const uint8_t *plan, size_t bytes, float *out, size_t floats, uint32_t sample_rate, int32_t stem)` returns a `uint32_t` status. Use 48000 Hz, `stem = -1` for the master or a zero-based channel index. `floats` must equal twice the frame count; output is LR interleaved. Check `blood_last_trap_code()` on the calling thread immediately after either native export, even on status 0. WASM callers must refresh views after a memory growth. The mono ABI above remains available.

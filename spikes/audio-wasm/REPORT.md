# Blood pkg/audio on wasm32 — spike report

**Verdict: yes, `pkg/audio` compiles and runs on `wasm32-unknown-unknown` with zero imports.**

## Setup

```sh
cd spikes/audio-wasm
blood pkg add audio --caps Fs
# package.blood: deps: [Dep { name: "audio", source: .Blood, caps: [.Fs] }]
blood build audio_wasm_spike.main --target wasm32-unknown-unknown --emit cdylib -o audio-spike.wasm
node test-wasm.mjs
```

The package has `caps: [.Fs]` because of WAV I/O helpers, but the DSP code we call touches no filesystem and the final wasm has **no imports**.

## Minimal example (`main.blood`)

`@export("render_audio_osc") pub fn render_audio_osc(mut out: [f32], sample_rate: u32, freq_hz: f32) -> u32` fills a buffer using `audio.PolyBlepOsc.new(0.0)` + `.step(audio.OscShape.Saw, freq_hz, 0.5)`.

- wasm binary: **4.2 KB** (only used DSP pulled in; no imports)
- exports: `memory`, `__wasm_call_ctors`, `blood_alloc`, `blood_free`, `render_audio_osc`
- Node test at 48 kHz, 1 s, 110 Hz: peak 0.498, all finite, zero-crossings 110 → correct pitch.

## Gotcha discovered

`PolyBlepOsc` uses the package constant `audio.SR = 48000` (`SR_F32 = 48000.0`); it has no rate parameter. Rendering that output at 44.1 kHz shifts pitch down (~101 Hz instead of 110 Hz). Use 48 kHz for these DSP helpers, or prefer the `*_at_sr` variants (filters etc.)/resampling where available.

## Implications for strudel-blood

- The 4-timbre custom engine was fine for the PoC, but the production audio kernel can be built on `pkg/audio` inside the same `wasm32-unknown-unknown` Blood build.
- Standardize the engine/UI sample rate on **48000 Hz** (or resample) before porting `pkg/audio` voices.
- Keep exported DSP functions free of `std.sys.Fs` to preserve zero-import wasm.

## Files

- `main.blood`, `package.blood`, `package.lock`
- `audio-spike.wasm`
- `test-wasm.mjs`

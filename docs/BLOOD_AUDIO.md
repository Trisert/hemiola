# Blood audio integration — 0.0.23

Scope: source inventory of the locked `pkg/audio` (f3fc22cb0bea), compared to the `audio.*` symbols used by engine/*.blood. Only the two new bindings and existing engine paths have runtime coverage here. The package is pre-alpha; regenerate the lock and test before switching compiler versions. Blood 0.0.23 uses a user cache, so a fresh checkout needs `blood pkg fetch` and `blood check` before a frozen build.

| Package area | Status and recommended ownership |
|---|---|
| core | Blood fast math is used. Keep harmony, groove and event ordering in the host for PsychoScript compatibility. Evaluate bandlimited resampling against linear interpolation at large pitch shifts. FFT is used through convolution. Ring buffers and foley sync are outside offline rendering. |
| dsp/synth | Current engine uses PluckVoice, FmVoice, CinemaDrum and ChipOsc plus PolyBlepOsc. Analog poly, modal, formant, Reese, riser, swell, braam and drum modules are candidates for new voices. Measure polyphony costs before changing the voice pool. |
| dsp/filters, automation, console, dynamics, events, kernel, level, voice_pick | Keep HMP2 event layout, routing and stem semantics. Blood already uses CytomicSvf. Compare compressor curves and automation boundaries before swapping mixer implementations. |
| dsp/fx and speech | Convolver processes sampled planes through `hem_convolve`. Space, saturate, grit and modulation effects remain candidates. Vocoder, VAD, pause handling and declick are distinct from instrument articulation. |
| sample | `hem_sfz` exposes normalized region records. Rust confines paths, decodes WAV, handles zones and schedules voices. `SfzPlayer` would enable stereo, CC1 crossfades, choke groups and loop envelopes. It requires a different buffer/voice bridge; compare pitch, latency and RAM on stereo fixtures first. Keep SF2 in RustySynth. |
| score | Keep the current PsychoScript/Strudel compiler, sessions and snapshots. Score, bounce, specs, rack and voice APIs would duplicate scheduling. |
| verify | Compare critic and QA metrics to calibrated host LUFS/peak tests before using them to make automatic mixing decisions. |

Reproduction: `cargo test --release --locked` in rust/ exercises a cross-block impulse including a partial final block, plus SFZ path, key and volume decoding. Use `tests/hmp2-reference.mjs` with HEM_BIN and HMP2_WASM for packed-plan parity. Sample planes are prepared on the host; the browser does not open SFZ files. No binary HMP2 layout changes. The optional Winter26 pack uses CC0 VSCO 2 CE notes and a synthetic IR; it is separate from the executable.

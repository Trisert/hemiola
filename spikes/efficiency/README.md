# Local CPU and memory comparison

Linux, a C compiler (`cc`), `sha256sum`, and the pinned Rust toolchain. Use two release builds with the same sample library. Each command is a separate process. Run on an idle machine, with TMPDIR on the same filesystem for both builds. Set `HEMIOLA_SAMPLES` to the directory containing the project assets if needed.

```sh
RUNS=4 cargo run --locked --manifest-path rust/Cargo.toml --example compare -- /path/to/old/hem /path/to/new/hem song.js > results.ndjson
```

The order alternates AB/BA. `wall` is monotonic elapsed time (seconds), `cpu` user+system seconds and `rssMiB` peak resident memory via Linux wait4. `compileMs` includes packing; `renderMs` only measures the native mixer stage. Report medians by song/build, keep hashes, and inspect any nonzero exit (also returned on WAV mismatch). OS file caches are left enabled. Do not use this meter for a long-lived daemon: work performed by another process would not be included.

`payloads.mjs` measures the token size of MCP data for existing sessions. It requires the optional development package `js-tiktoken@1.0.21`, not needed at runtime. Run `HEM_BIN=/path/to/hem node spikes/efficiency/payloads.mjs session-name`. The o200k_base counts are estimates of context size, not actual billing. The validation and script input sizes are simulated without changing the session. Use a disposable session for benchmarks if session creation on first access matters.

`token-edits.mjs` benchmarks selective `song_inspect` + guarded `song_patch` against full-source replacement (`song_source` + `song_validate` + guarded `song_script`, plus a non-strict `full_replace_no_validate` baseline) across three synthetic v2 PsychoScript sizes on a fresh isolated daemon, measuring actual UTF-8 bytes and `js-tiktoken` token counts (wire pretty-printed and compact JSON) and verifying source, compiled events, channel IR, `hem plan --strict`, and packed HMP2 binary equivalence. Run `JS_TIKTOKEN_DIR=/path/to/node_modules HEM_BIN=/path/to/hem node spikes/efficiency/token-edits.mjs [--encoding o200k_base] [--out report.json]`.

## Stereo path diagnostic

Run `node spikes/efficiency/check-stereo-path.mjs plan.hmp2 bounce.wav [startSeconds [durationSeconds]]` on a hard-panned left/right sampler pair. Supply a paged HMP2 v1 plan with no synth events or automation and its matching 48 kHz stereo PCM16 WAV. Each channel must contain signal in the selected window.

The script fits a constant gain per channel and reports the residual relative to the bounce, the peak error in PCM16 units and its absolute time. An exact match has `relativeErrorDb: null` (negative infinity). Filtering and mastering can contribute to the residual. Use `tests/native-stereo.mjs` for the independent mixer regression test.

## Offline stress profiles

`HEM_BIN=$PWD/rust/target/release/hem cargo run --locked --manifest-path rust/Cargo.toml --example stress -- out/stress` uses a dedicated disposable output directory. It generates 16-second synthetic probes, source files, PCM intermediates and `results.json`. The 257-channel input exercises native rejection. The 16×8 test requests 128 concurrent notes; 2.7 could steal voices above 64.

- [FL Studio forum workload](https://forum.image-line.com/viewtopic.php?t=220814): 36 WAV inputs, −7 dB, three linear-phase EQs, three MicroShifts and four Ozone instances per strip including master. The published machine reached 250 instances before failure with the first settings. Here a mono delay feeds three serial stereo buses each with cutoff, drive and compressor. Nine batches of four, then one master pass over a normalized stereo sum. Master uses two mono delays for L/R and three shared stereo buses. The dry baseline retains the same batch structure. These are native operations, not commercial plug-ins or equivalent DSP cost.
- [Live 11/12 benchmark](https://www.youtube.com/watch?v=wBTm9bimUX8): 134 Diva/Serum tracks reported on Apple Silicon. Here 134 alternating FM presets with four-note chords and filter automation run in groups of up to 16, followed by a master pass. Only the logical track count is replicated. No original session, MIDI or recording was used.

Each batch sums PCM16 intermediates in `f64` and peak-scales the sum before the final pass. `wall` includes orchestration and summing but not fixture generation. `cpu` sums only CLI CPU time. `peakMiB` is the maximum child RSS, excluding the runner process. `rail` counts samples at integer full scale; it is not a true-peak measurement. Offline throughput does not establish realtime dropout performance. Do not compare these numbers directly to DAW load meters.

`HEM_BIN=$PWD/rust/target/release/hem cargo run --locked --manifest-path rust/Cargo.toml --example limits -- out/limits` checks event and sample-plane limits. Dense note triggers are synthetic throughput tests. Avoid playing these stress fixtures at monitor level.

For DSP 2.8 append `--native` after the output directory to render all 134 synth tracks in one pass and each 36-WAV fixture in its own pass. The FX run uses 108 nested buses (three per input) plus per-channel delays. There is no separate batch normalization or extra master FX chain in this variant. The previous grouped path remains available without the flag. The two paths have different gain staging and voice allocation. Use the `limits` example for 40, 42 and 192 seconds of repeated sampled notes. Run probes separately from builds for wall-time comparisons.

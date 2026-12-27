# Issue #23 — Bounded Streaming Prototype for Long Stereo Renders

This directory and [`rust/examples/stream-23.rs`](../../rust/examples/stream-23.rs) prototype bounded-memory streaming for long stereo HMP2 renders on base commit `973a3dd`, without modifying production code.

## Streaming synthesis vs output-only (explicit scope)

On base `973a3dd`, Blood (`engine/hmp2.blood`) only exports one-shot full-buffer entry points:

- `render_events(events, out, sr)` (mono v1)
- `render_project(buf, out, sr, stem)` (stereo HMP2)
- `render_staged(buf, out, sr, stem, mode)` (stereo HMP2 with premaster capture/replay)

Because Blood does **not** yet expose a stateful session ABI, this prototype separates two distinct modes:

| Mode | Synthesis streaming? | Output streaming? | Memory growth with duration |
| --- | --- | --- | --- |
| `stateful-stream` (pure Rust HMP2 v1/v2 DSP reference) | **Yes** | **Yes** | `O(block_frames + fixed_FX_state + plan_bytes)` |
| `stateful-offline` (same Rust DSP reference) | No | Yes | `O(frames * 2 * 4B + fixed_FX_state + plan_bytes)` |
| `blood-output-only` (real `hemiola::engine::render_packed`) | **No** | Yes | `O(frames * 2 * 4B + plan_bytes)` |

`stateful-stream` prioritizes real stateful DSP across block boundaries:

- Parses HMP2 v1/v2 binary plans (rejects sample-plane flags `4 | 8` explicitly rather than dropping them).
- Preserves voice pool (up to 1024 voices, oldest-of-channel stealing), ADSR release gating, and automation lane ramps/log ratios across arbitrary block splits.
- Preserves per-channel Cytomic TPT SVF filters, `tanh7` drive, HMP2 v2 mono channel delays and nested bus routing (bus SVF, drive, stereo-linked RMS compressor), shared delay send SVF, 8-line Householder FDN reverb (predelay + 4 allpass diffusers + tank), stereo ping-pong delay (Hermite4 + damped feedback + smoothed delay time), stereo 3-phase ensemble chorus, master glue compressor sidechain HPF/GR ballistics, soft limiter, and end-of-render fade (480 frames, handles fades straddling partial blocks and durations shorter than 480 frames).
- Appends configurable `tail_frames` cleanly after nominal project end so FX decay rings out without truncation.
- Streams stereo PCM16LE WAV output to a uniquely named temporary file in the destination directory, patches RIFF/data sizes on completion, and atomically renames over the destination only when finished. Cancellation drops the temp file guard, leaving pre-existing destinations unchanged and leaving zero `.hem-stream-*.tmp` files behind.

## Proposed Blood stateful C ABI (follow-up production work)

To bring true streaming synthesis to Blood itself, add a session ABI mirroring `render_project`:

1. `render_stream_open(buf, len, sr, stem, tail_frames, out_handle) -> u32` (runs full HMP2 preflight once, allocates `HVoice[]`, `HLanes`, `HMix`, `HRoutes` once).
2. `render_stream_block(handle, out_interleaved_f32, max_floats, out_frames_written) -> u32` (advances persistent state for up to `max_floats / 2` frames; handles partial final blocks and end-of-stream fade; checks `blood_last_trap_code()` immediately after return).
3. `render_stream_close(handle)` (releases session state safely on completion or cancellation).

## Build and test commands

These commands are meant to be run by the maintainer (this session did not build binaries):

```sh
export TMPDIR="$(mktemp -d ~/.cache/iv.XXXXXX)"
cargo build --manifest-path rust/Cargo.toml --release --locked --example stream-23
bun tests/issue-23/run.mjs
```

Optional overrides for longer memory curves:

```sh
LONG_SEC=180 BLOCK_FRAMES=1024 bun tests/issue-23/run.mjs
```

Direct CLI usage:

```sh
rust/target/release/examples/stream-23 verify
rust/target/release/examples/stream-23 bench-mem --mode stateful-stream --duration-sec 60 --block-frames 1024 --out "$TMPDIR/s.wav"
rust/target/release/examples/stream-23 blood-compare --duration-sec 2 --block-frames 257 --out-dir "$TMPDIR/cmp"
```

## Caveats

- Linux ARM64 release, 48 kHz stereo, 1024-frame blocks: peak RSS was 3548 KiB at 5 s and 3416 KiB at 60 s for the streaming reference. At 60 s, the offline reference used 25856 KiB and one-shot Blood used 26860 KiB. These are separate process measurements; small differences include startup noise.
- `stateful-rust-dsp` implements the real HMP2 v1/v2 mixer/FX/routing/automation state graph, while its voice oscillators (`Voice::step`) are a lightweight reference synth rather than Blood's `HVoice` oscillators/noise tables. Expect timbre differences vs `blood-output-only`.
- HMP2 sample planes (flags bit 2 dense / bit 3 paged) are explicitly rejected with `Unsupported` by `stateful-rust-dsp`.
- On Linux, `vmHwmKiB` is read from `/proc/self/status` and reflects process-lifetime peak RSS; `tests/issue-23/run.mjs` therefore spawns a separate process per mode in `bench-mem`.
- Standard RIFF32 WAV caps output near 4 GiB (`u32::MAX - 36` data bytes, ~6.2 hours of 48 kHz stereo PCM16); the streaming writer enforces this limit explicitly before writing.

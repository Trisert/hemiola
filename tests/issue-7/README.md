# Issue #7: Cold and Warm Render Benchmarks

Serial benchmark harness measuring cold and warm daemon renders for three synthetic Hemiola v2 (`// @hemiola 2`) workloads: `synth`, `sampler`, and `bus`.

## Workloads

All inputs are generated synthetically inside an isolated temporary directory. No external or private audio files are used.

- **`synth`**: 5 channels — `va_pad` (`unison: { voices: 3, detuneCents: 10, spread: 0.65 }`, low-pass resonance, `autoPan`, `automateCurve` on cutoff), `acid_bass`, `fm_lead` (per-channel delay), `kick`, `hat`. No sampler, buses, or shared sends.
- **`sampler`**: 3 synthetic PCM16 mono WAV channels generated in `HEMIOLA_SAMPLES` — `keys` (multi-zone key map, velocity layers, round-robin, ping-pong loop, vibrato expression), `pluck` (synthetic 0.25 s decaying-noise IR convolution), `bass`.
- **`bus`**: 6 synth channels routed into 3 child stereo buses (`drums`, `synths`, `leads`) feeding `mix_sub` with bus inserts (`cutoff`, `drive`, `comp`), shared `reverb`/`delay`/`chorus` sends, `sidechain` ducking from `kick`, and parameter automation.

Default length is 8 bars at 120 BPM (16 s, 768,000 stereo frames at 48 kHz, 3,072,044-byte PCM16 WAV).

## Methodology

Runs execute **strictly serially** (one daemon, one workload, one trial at a time):

1. **`cold`**: Starts a fresh daemon per trial (empty PCM, pre-master, decoded WAV, and sample-plane caches), runs `session.script` (timed separately as `compileMs`), then runs `session.render` (`cached: false`, `premasterReused: false`).
2. **`warmPcm`**: Keeps the final cold daemon running and repeats `session.render` with the exact same project (`cached: true`). Verifies PCM payload SHA-256 matches `cold`.
3. **`warmPremaster`**: On the same live daemon, alternates static `master.gainDb` between `-0.2` and `-0.1` to force a final PCM cache miss while exercising Blood's pre-master reuse path (`cached: false`, `premasterReused: true`). Verifies determinism per gain variant.

Metrics reported as median (with min/max and per-run samples):

- **Wall time** (`wallMs`, `compileMs`, `engineRenderMs`) via `std::time::Instant` and daemon-reported `renderMs`.
- **CPU time** (`cpuUserMs`, `cpuSysMs`, `cpuTotalMs`) from `/proc/<daemonPid>/stat` deltas.
- **Scheduling** (`mainCpuMs`, `runQueueMs`): main-thread execution and runnable wait from Linux `/proc/<daemonPid>/schedstat` around each render RPC. These counters exclude helper threads and client delays. Zero wait may indicate disabled scheduler accounting. Keep wall times intact; subtracting wait cannot reconstruct an idle host.
- **Peak RSS** (`peakRssKiB`) from `/proc/<daemonPid>/status` `VmHWM`.
- **PCM checksum** (`pcmSha256`): SHA-256 of the raw PCM16 payload after the 44-byte RIFF header.
- **Environment & load**: Git commit/branch/dirty state, binary SHA-256, `hem version`, CPU/OS/memory, `/proc/loadavg` before/after each workload, and `concurrentLoadFlagged` (`load1 / cpus > 0.75`).

## Usage

```sh
PATH="$HOME/.blood/toolchains/v0.0.23:$HOME/.cargo/bin:/usr/bin:/bin" \
BLOOD_CC="$HOME/.local/bin/clang" \
TMPDIR="$(mktemp -d "$HOME/.cache/hem7.XXXXXXXX")" \
HEM_BIN="$PWD/rust/target/release/hem" \
HEMIOLA_ROOT="$PWD" \
RUNS=5 \
BARS=8 \
OUT_JSON="$PWD/tests/issue-7/results.json" \
cargo run --locked --release --manifest-path rust/Cargo.toml --example bench-render
```

The harness lives in `rust/examples/bench-render.rs` with helper modules under `rust/examples/render_bench/` and uses only existing crate dependencies plus standard Linux tools (`sha256sum`, `getconf`, `uname`, `ps`, `git`). It does not require Node or Bun.

Environment overrides:

- `HEM_BIN`: path to `hem` binary (default: `rust/target/release/hem`).
- `HEMIOLA_ROOT`: repository root for Hemiola resources (default: repo root).
- `TMPDIR`: base directory for isolated socket, sample root, scripts, and WAV output (default: `~/.cache`).
- `RUNS`: serial trials per workload/mode, 1–50 (default: `5`).
- `BARS`: project length in bars at 120 BPM, 1–32 (default: `8`).
- `OUT_JSON`: optional path to write the JSON report.

## Limitations

- `session.script` invokes `pack_project` (`rust/src/song.rs:200`), so for `sampler` cold runs the WAV decode and sample-plane build occur during `compileMs` before `session.render` executes (which then reports `sampleCache` hits).
- CPU time uses Linux `/proc/<pid>/stat` ticks (`CLK_TCK`, typically 100 Hz / 10 ms resolution), so sub-tick warm runs may quantize to 0 ms.
- `VmHWM` is the kernel high-water mark for the daemon process lifetime; warm modes run on the same daemon started for the last cold trial.
- `warmPcm` includes Unix-socket NDJSON RPC overhead and WAV file serialization, not just in-memory cache lookup.
- `warmPremaster` measures alternating static master gain edits (`-0.2`/`-0.1`); `compileMs` is reported separately from `wallMs`.
- Standalone CLI (`hem render`) process-spawn overhead is excluded.
- When `concurrentLoadFlagged` is `true`, wall times reflect contention from other processes on the host.

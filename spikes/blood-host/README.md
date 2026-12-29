# Blood host experiment (#47–49)

This prototype builds upstream PsychoScript, a small legacy Song packer and
Hemiola's existing DSP into one native program. Rust, Node and Bun are absent
from the executable's runtime path. Node is only the comparison driver.
Use trusted fixtures in disposable directories: the program writes fixed
filenames in its working directory. Do not expose this as a service.

## Linux build

Use the Blood 0.0.23 compiler and its bundled store, Clang and LLD on PATH.
`build.sh` reads pinned git objects without modifying either dependency.
The build strips `@export` lines from staged DSP copies: the executable
uses ordinary Blood calls, while production keeps its C ABI untouched.
The PsychoScript pin is `aebf7d674d4c1467d543d125d1b00e3827797ac8`;
audio, regex and verify come from the Blood tag in `engine/package.lock`.

```sh
export TMPDIR="$(mktemp -d "$HOME/.cache/hem47.XXXXXXXX")"
git clone https://github.com/anomalyco/psychoscript.git "$TMPDIR/ps"
git clone --depth 1 -b v0.0.23 https://github.com/anomalyco/blood.git "$TMPDIR/blood"
bash spikes/blood-host/build.sh "$TMPDIR/ps" "$TMPDIR/blood" "$TMPDIR/build"
node spikes/blood-host/verify.mjs "$TMPDIR/build/hem-blood"
```

For a single case, from the checkout root:

```sh
mkdir "$TMPDIR/one"
sed 's/for (i = 1, j = 1;i < descriptions.length;/i = 1; for (j = 1;i < descriptions.length;/' \
    rust/guest/strudel-guest.js > "$TMPDIR/one/song.js"
cat tests/issue-40/fixtures/03-polyphony.js rust/src/converter.js >> "$TMPDIR/one/song.js"
(cd "$TMPDIR/one" && "$TMPDIR/build/hem-blood" song.js > song.json)
```

The runner consumes a complete PsychoScript program body. Check exit status
before reading outputs. `events.bin` holds 64-byte little-endian v1 records;
`mono.f32le` holds 48 kHz mono float samples. The `.b3` files contain binary
BLAKE3 digests. The driver checks the full ordered Song and both digests
against #40. Each run gets a new directory so stale outputs cannot pass.

The mono path limits duration to 12 seconds and event count to 1024.
It retains the 8000 ms VM limit. The JS guest and converter
use the #40 baseline with one compatibility edit in memory: move `i = 1`
before the `for` loop in Strudel's parser because the pinned VM rejects
the comma initializer. User scripts are untouched. #38 is a separate change.

## Stereo probe (#48)

The same binary accepts a v2 script returning ProjectIR v1. The driver
assembles the v2 guest, `shared/daw.js`, `const daw = createDaw();`,
the project script and `return daw.toIR();`. Blood expands clips, converts
beats into sample positions, packs HMP2 **layout version 1**, then calls
`render_project` for the stereo master. The three version numbers refer
to different interfaces.

`stereo.js` is the minimal example. Use ordered, unmuted clips in 4/4
with at most 60 seconds, 64 clips, 64 repeats per clip, 16 channels and
1024 expanded notes. Use `bell`, `fm_warm_pad`, `fm_lead`, `pluck`, `kick`, `snare` or
`hat`, with channel gain and pan. The probe supports velocity, accents,
transpose, master gain, ceiling and `bypassComp`. The extended path covers
HMP2 layout 2 for flat buses, compressor inserts, ADSR, per-channel delay,
and delay filtering. It supports swing, seeded timing and gain variation,
one send of each kind, and ordered channel automation (one lane per
target, strictly increasing frames, up to 1024 points total).
This trusted-input experiment checks referenced patterns only and does
not replace production validation.

The outputs are `plan.hmp2`, `stereo.f32le` (48 kHz interleaved left/right)
and binary BLAKE3 digests `plan.b3` and `stereo.b3`. Run in a new directory.
The comparison uses Rust only to generate independent expectations. From
the repository root, after building the Blood binary above, use a fresh
Cargo target directory to avoid ambiguous library matches:

```sh
export CARGO_TARGET_DIR="$TMPDIR/oracle-target"
cargo build --locked --release --lib --manifest-path rust/Cargo.toml
d="$CARGO_TARGET_DIR/release/deps"
export LD_LIBRARY_PATH="$PWD/rust/target/engine-native"
rustc --edition 2024 -L dependency="$d" -L native="$LD_LIBRARY_PATH" \
  --extern hemiola="$(ls "$d"/libhemiola-*.rlib)" \
  --extern blake3="$(ls "$d"/libblake3-*.rlib)" \
  --extern serde_json="$(ls "$d"/libserde_json-*.rlib)" \
  spikes/blood-host/reference.rs -o "$TMPDIR/reference"
node spikes/blood-host/stereo.mjs "$TMPDIR/build/hem-blood" "$TMPDIR/reference"
node spikes/blood-host/extended.mjs "$TMPDIR/build" "$TMPDIR/reference"
node spikes/blood-host/service.mjs "$TMPDIR/build"
```

## CLI and local sessions

Run one process per private working directory with `daw.js`, `daw-only.js`, `strudel.js`
and `converter.js` from the build. Do not share that directory with other
writers. `hem-blood render /absolute/path/to/project.js` assembles a v1 or
v2 guest and publishes `render.wav` (PCM16) via a temporary file. The
diagnostic mode instead accepts a preassembled program and emits raw data.

For projects using only the DAW API, put `// @hemiola 2 daw-only` on
the first line. This explicitly skips the compatibility bundle in CLI and
MCP. Keep the ordinary header for projects using Strudel or music globals.
Use `node spikes/blood-host/isolate.mjs "$TMPDIR/measure" "$TMPDIR/build"`
to compare synthetic silence and the same stereo project with both guests.
The three-pass medians are elapsed ms, CPU ms and peak RSS KiB.

`hem-blood mcp` serves local stdio using Blood's MCP and JSON-RPC packages.
It supports `song_script`, `song_status`, `song_source`, `song_snapshot_save`,
`song_snapshot_restore`, `song_render`, `session_list`, `song_snapshot_list`
and `song_patch`. Patches require `rev` and 1–16 unique, non-overlapping
`find`/`replace` edits against the original source. These experimental responses
differ from production. Use `session`, `rev`, `sourceHash` and string
snapshot `id`. Script changes and restores validate before updating the
revision. Snapshots store source in memory and restore by reevaluating it.
Assets can therefore change between save and restore. The session limit
is 64 with up to 16 snapshots each and 64 MiB total source/JSON payload.
Rendering uses a fixed `render.wav` in the server directory.

The sampler accepts up to 96 mono PCM16 WAV zones per channel or a local
SFZ mapped to key ranges, velocity, sequence position and volume. WAV zones
support slices, loop offsets, ping-pong, reverse and per-key round robin.
Channel convolution requires a mono PCM16 impulse at 48 kHz, at most 2 s.
Only flat ASCII filenames in the private directory are accepted. Symlinks
are rejected. Files must be immutable for the duration of a call. Limits:
8 MB per file, 8 million decoded frames and 8 million plane frames per
project, 32 million playback iterations. The dense plane uses HMP2 flag 4.

## Benchmark

For matched v2 script-to-WAV runs, use
`bash spikes/blood-host/benchmark.sh "$TMPDIR/build/hem-blood" matched`.
Both hosts load the same guest and script, run the VM, pack and render
stereo, and write PCM16. Each case uses six alternating fresh pairs.
Every WAV must match byte for byte. Columns: elapsed ms, CPU ms, peak
RSS MiB (medians). The Rust adapter uses production IR validation and
skips the browser bridge; Blood validates its supported subset. This
measures the shared rendering task, excluding sessions and daemon startup.

Run `bash spikes/blood-host/benchmark.sh "$TMPDIR/build/hem-blood"` on
Linux. Use a fresh target and private temp directory. The test alternates
order within pairs, runs one child at a time, and checks packed and PCM
hashes after each process. `runs.json` records six single-process samples
per implementation and two batches of six renders each. The warm median
uses the last five in each batch. Each render still creates a fresh VM;
warm means same process, without a session PCM cache. The OS page cache
is not flushed. `wait4` reports user plus system CPU and peak RSS in KiB
per process, excluding the comparison driver. Timings cover compilation,
packing, rendering, hashing and file writes. They exclude WAV conversion,
daemon and MCP traffic. Both sides use the same DSP and sample rate.

The Rust side calls `compile_for_render` including production validation
and its compatibility bridge. Blood reads an already assembled guest file
and checks a narrower contract. The mono Rust adapter packs a second time
to obtain the packed hash. Results describe these complete paths, not
isolated language speed. No cross-platform or full-host parity is implied.

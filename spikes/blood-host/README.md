# Blood-only v1 host experiment (#47)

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

The experiment limits duration to 12 seconds and event count to 1024.
It retains the 8000 ms VM limit. It does not implement full validation of
untrusted input, samples,
sessions, MCP, or production output management. The JS guest and converter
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

`stereo.js` is the supported example. Use ordered, unmuted clips in 4/4
with no swing, at most 64 clips, 64 repeats per clip, 16 channels and
1024 expanded notes. Use `bell`, `fm_lead`, `pluck`, `kick`, `snare` or
`hat`, with channel gain and pan. The probe supports velocity, accents,
transpose, master gain, ceiling and `bypassComp`. Automation, sends, buses,
custom channel parameters and HMP2 layout version 2 are outside this subset.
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
```

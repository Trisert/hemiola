# Legacy sequencing references

Captured on Linux aarch64 at `9f9fcda`, Rust 1.99.1, PsychoScript 0.10.3,
Blood 0.0.23 and `engine/package.lock` (audio `f3fc22cb0bea`).
From the root with these tools on PATH:

```sh
cargo run --manifest-path rust/Cargo.toml --release --locked --example legacy_reference
```

For intentional regeneration on the baseline only, append `-- --capture`
and then run the normal command in a fresh process. Each invocation repeats
each case in-process; warm means the same process, with a fresh VM and
render, no session cache. Cold means process start, not a cleared OS cache.
Compare ordered Song JSON, `[start, length]` from each packed v1 record,
and BLAKE3 of packed bytes and mono 48 kHz little-endian f32 PCM.
Inspect platform-dependent DSP differences before accepting any new hashes.

The last two scripts are copies of `runtime/examples/demo-song.js` at
120 and 100 BPM. The latter can exceed the 8000 ms VM limit in debug
or under contention (#36); report timeouts separately, never as silence.
The boundary fixture includes previous-cycle tails and a one-frame note.

# Issue #16 — Dense vs paged HMP2 sample-plane boundary regression

Standalone Bun regression runner verifying parity between dense (`flags & 4`) and 4096-frame paged (`flags & 8`) HMP2 sample planes using the production `engine/engine.wasm` (`render_project`). Extends the boundary coverage in `rust/src/render_plan.rs:1424`.

## What it verifies

- **Mixer block boundaries & page edges**: dry impulses at 128-frame mixer block boundaries (`0, 127, 128, 11903, 11904`), 4096-frame page edges (`4095, 4096, 8191, 8192`), the `render_plan.rs:1424` tail frame (`11921`), and final partial-tail frames (`11999`), including adjacent edge pairs with distinct signed amplitudes.
- **Zero pages & end-fade parity**: silent middle page (`page 1`, frames `4096..8191`) stored as table offset `0` in paged mode, verified with both compressor-bypass/no-fade (`flags = 2 | 4` vs `2 | 8`) and end-fade (`flags = 1 | 4` vs `1 | 8`, matching `render_plan.rs:1424`).
- **Shared pages & partial tails**: 2-channel stereo plan (`pan = -1` / `+1`) reusing a single 4096-frame page across the same channel, across channels, and as a partial tail page (local offsets `>= 3808` active in full pages `0`/`1`, ignored in partial tail page `2`), plus nonzero valid sentinels in unused tail slots and short partial-tail lengths (`128, 129, 4097`) with a zero-offset silent channel.
- **Channel & oracle assertions**: bit-for-bit equality between dense and paged PCM (`Float32Array` bitwise comparison) on master and per-channel stems, plus exact expected soft-limited nonzero values and exact `0.0` silence on both L and R channels.
- **Validation**: rejects `u32::MAX`, unaligned, and forward page offsets (code `2`), plus `NaN` in an unused partial-tail slot or dense plane (code `7`).

## Running

```sh
bun tests/issue-16/run.mjs
```

Set `HMP2_WASM=/path/to/engine.wasm` to target another build. No Node, npm, daemon, network, or external binaries are required.

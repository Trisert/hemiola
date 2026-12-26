# Native render measurements (#7)

[Raw results](results.json) from runner `ef7b497` on Linux arm64 (2 Neoverse-N1 CPUs, 11924 MiB), Rust 1.99.1, Blood 0.0.23, DSP 2.10.0. Engine built in release mode from `61b7b0d`; the Rust example ran in debug mode. Five serial trials per cell, 8 bars, 768000 stereo frames at 48 kHz. See [method and commands](README.md). To reproduce this runner profile omit `--release` from the example invocation and point `HEM_BIN` at the release engine.

**Shared host:** load1 was 4.71 at start and 3.96 at end. These elapsed times include substantial scheduling delays. Use a quiet host for performance comparisons. Columns are independent medians in milliseconds except memory. CPU covers the daemon process; wait covers its main thread. RSS is the process lifetime high-water mark.

| Workload | Mode | Wall | CPU | Queue wait | RSS KiB |
|---|---|---:|---:|---:|---:|
| Synth | Cold | 5618.053 | 2900 | 2768.977 | 37472 |
| Synth | PCM | 15.578 | 10 | 7.522 | 37276 |
| Synth | Premaster | 156.773 | 90 | 64.185 | 50060 |
| Sampler | Cold | 1349.127 | 700 | 647.073 | 48888 |
| Sampler | PCM | 62.933 | 30 | 34.174 | 48352 |
| Sampler | Premaster | 261.673 | 130 | 130.448 | 69860 |
| Bus | Cold | 4358.061 | 2550 | 1766.048 | 38776 |
| Bus | PCM | 13.581 | 10 | 6.158 | 42948 |
| Bus | Premaster | 146.854 | 90 | 55.389 | 54276 |

PCM SHA-256 values matched the previous runner at `33dbae4` on the same release engine for all workloads, including both premaster gain variants. Each cold result matched its PCM cache hit. The JSON includes hashes, sample counts, cache states, binary digest and individual timing measurements.

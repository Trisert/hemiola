# Issue #7 Benchmark Results

Recorded from [results.json](results.json) via serial execution (`RUNS=5`, `BARS=8`, 120 BPM, 16 s / 768,000 stereo frames @ 48 kHz, 3,072,044-byte PCM16 WAV).

## Environment

- **Commit**: `61b7b0d0b1ab154f61c97c43152eb728f86845f6` (`helium/7`, `dirty: true` for new `tests/issue-7/` files)
- **Binary**: `/home/hermes/hemiola/rust/target/release/hem` (`sha256: 27583f5a59359e39a461735d0db2edbd42e57ca0cdeb064612d93aa7f42adfb1`)
- **Engine**: host `0.1.0`, DSP `2.10.0`, Blood `0.0.23`, HMP2 `[1, 2]`
- **Hardware**: `Linux 7.0.0-1017-oracle aarch64`, ARM `Neoverse-N1`, 2 CPUs, 11,924 MiB RAM, Node `v26.8.2`, `CLK_TCK=100` (10 ms/tick)
- **Timestamp**: `2026-12-26T08:34:23.354Z`

> **Concurrent host load FLAGGED** (`load1 / cpus > 0.75`):
> start `load1=4.41` (`ratio=2.21`), end `load1=6.00` (`ratio=3.00`), peak during `sampler` `load1=6.56` (`ratio=3.28`).
> Active neighbors at start included `hindsight-api`, `clang`, `hem`, and `node-MainThread`.
> Wall times are inflated relative to CPU times (e.g., `synth` cold wall 7244 ms vs CPU 2960 ms).

## Median Results (5 serial runs)

| Workload | Mode | Events | Median wall (ms) | Compile (ms) | Engine (ms) | CPU total (ms) | Peak RSS (KiB) | Deterministic |
|---|---|---:|---:|---:|---:|---:|---:|---|
| `synth` | `cold` | 264 | 7244.060 | 275.684 | 7208.620 | 2960 | 37196 | yes |
| `synth` | `warmPcm` | 264 | 45.381 | 0.000 | 40.260 | 0 | 37192 | yes (= cold) |
| `synth` | `warmPremaster` | 264 | 338.467 | 348.405 | 298.630 | 100 | 49700 | yes |
| `sampler` | `cold` | 64 | 1697.679 | 981.498 | 1583.680 | 730 | 49120 | yes |
| `sampler` | `warmPcm` | 64 | 44.829 | 0.000 | 43.660 | 30 | 49076 | yes (= cold) |
| `sampler` | `warmPremaster` | 64 | 312.553 | 98.501 | 184.420 | 140 | 75628 | yes |
| `bus` | `cold` | 360 | 4604.242 | 226.992 | 4590.750 | 2590 | 37968 | yes |
| `bus` | `warmPcm` | 360 | 23.131 | 0.000 | 18.220 | 10 | 37120 | yes (= cold) |
| `bus` | `warmPremaster` | 360 | 164.988 | 249.019 | 152.060 | 80 | 51952 | yes |

## PCM Payload Checksums (SHA-256)

| Workload | `master.gainDb = -0.1` (`cold` & `warmPcm`) | `master.gainDb = -0.2` (`warmPremaster`) |
|---|---|---|
| `synth` | `0181e2371d64a8b71488fb429a91729ff6e90bf15c908e07fd271e346d4b9e19` | `72d6b8b04e68c779d9e89d517c4701fc67315f95c8f59bb4e58bc1688ac440a9` |
| `sampler` | `82e7343be0b6878aa6592e2db9c27bd69c0b73f88df385546e8bb45c8ed0a7c0` | `58513c24b49f5467da757c5cb362057219c61abe09620dfc2e08b8fa2c4f4c65` |
| `bus` | `a2fb535f64e270c1745f1b0a4a29e66f589ca331345c0c5af8cb24850b8f3789` | `2ca4d6d3ca5f89402a95d7fc2c22d438b374ce21216d999838b279c5ee70b892` |

## Observations & Limitations

- **Sample cache warming inside `session.script`**: In `sampler` cold trials, `session.script` calls `pack_project` (`rust/src/song.rs:200`), which decodes the synthetic WAVs and builds sample planes during script application (`compileMs` median 981.5 ms cold vs 98.5 ms warm). Consequently, the subsequent `session.render` reported `sampleCache: { built: 0, reused: 3, decodedHits: 4, residentBytes: 8906944 }`.
- **Host contention**: Because `load1/cpus` was 2.21–3.28 throughout the run, wall-clock medians are unsuitable as uncontended performance baselines; re-run on an idle host for tight wall-time comparisons.
- **CPU tick quantization**: `CLK_TCK=100` (10 ms granularity) quantizes sub-tick `warmPcm` calls to 0–30 ms.
- **RSS high-water mark**: `VmHWM` is cumulative for the daemon process lifetime. Warm phases share the final cold daemon process; `warmPremaster` increases `VmHWM` due to the staged stereo pre-master buffer.
- **Scope**: Measures the warm-daemon Unix-socket RPC path (including WAV file writes on `warmPcm`). Standalone CLI (`hem render`) startup overhead is excluded.

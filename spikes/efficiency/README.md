# Local CPU and memory comparison

Linux, Node 24 and a C compiler, no extra packages. Use two release builds with the same sample library. Each command is a separate process. Run on an idle machine, with TMPDIR on the same filesystem for both builds. Set `HEMIOLA_SAMPLES` to the directory containing the project assets if needed.

```sh
RUNS=4 node spikes/efficiency/compare.mjs /path/to/old/hem /path/to/new/hem song.js > results.ndjson
```

The order alternates AB/BA. `wall` is monotonic elapsed time (seconds), `cpu` user+system seconds and `rssMiB` peak resident memory via Linux wait4. `compileMs` includes packing; `renderMs` only measures the native mixer stage. Report medians by song/build, keep hashes, and inspect any nonzero exit (also returned on WAV mismatch). OS file caches are left enabled. Do not use this meter for a long-lived daemon: work performed by another process would not be included.

`payloads.mjs` measures the token size of MCP data for existing sessions. It requires the optional development package `js-tiktoken@1.0.21`, not needed at runtime. Run `HEM_BIN=/path/to/hem node spikes/efficiency/payloads.mjs session-name`. The o200k_base counts are estimates of context size, not actual billing. The validation and script input sizes are simulated without changing the session. Use a disposable session for benchmarks if session creation on first access matters.

# Issue #13 — Phase-preserving `.s16le` metadata, docs, and validation

Verifies that Hemiola documents and exposes the actual phase-preserving `.s16le` STFT processing contract additively via `engine_info`, `render_plan::capabilities`, and `hemiola_guide`, and that malformed assets and configs are rejected during real packing/rendering.

## What it tests

- **MCP discovery**: `tools/list` (`engine_info` description), `engine_info` (all existing fields preserved + additive `phasePreserving` contract + daemon compatibility), and `hemiola_guide` (`scripting` and `mcp` topics).
- **Validation and reuse**: `song_validate` packs v2 plans and rejects missing assets. For valid inputs its `capabilities.phasePreserving` matches `engine_info.phasePreserving`. The test verifies cold and warm transform counts, changes the source bytes without changing the path or file length, and checks that a subsequent malformed replacement fails during rendering.
- **Valid `.s16le` roundtrip**: synthetic 48 kHz mono `.s16le` fixture passes `song_validate` (`strict: true`), `hem pack --strict` (HMP2 with sample plane flag set), and MCP `song_script` + `song_render`.
- **Malformed assets & configs**: `hem pack --strict` rejects empty, odd-length, bare `.s16le`, traversal (`../`), absolute path, symlink (when supported by filesystem), directory, missing file, unknown keys (`side`, `noise`, `width`, `tilt`, `gain`), out-of-range `floor` (`-0.1`, `10.1`), out-of-range `cutoffHz` (`0`, `99`, `24001`), and invalid triggers (0 events, 2 events, non-C4 note, tuned channel). MCP `song_script` + `song_render` returns `isError: true` on representative malformed cases.

## Running

```sh
HEM_BIN=/path/to/hem node tests/issue-13/run.mjs
```

Uses an isolated temp directory under `$HOME/.cache`, private `SB_DAEMON_SOCK`, private `HEMIOLA_SAMPLES`, and synthetic audio only. Stops only the daemon it started.

# Issue #28 — SFZ playback comparison & Issue #15 `default_path` migration checks

Focused Bun ESM harness comparing SFZ import/playback against the explicit WAV-zones production path using synthetic 48 kHz mono PCM16 WAV fixtures inside isolated temporary directories. No builds, daemons, network access, or external recordings are used.

## Architecture on base `8d1ce19`

`cpuMs` measures user plus system CPU for the full child process, including
startup and compilation. `wallMs` includes scheduling delays. `renderMs`
is the engine's elapsed time. Each case is a single run, not a speed ranking.
Continuous velocity endpoints use the same f32 precision as event gains.
Distinct decimal endpoints rounding to the same f32 are indistinguishable;
use separate representable values when authoring gaps.

There is **no alternate native SFZ playback backend** (such as Blood `SfzPlayer`) on `8d1ce19`. Both SFZ and explicit WAV zones execute the same Rust host playback function (`rust/src/render_plan/sampler.rs::play()`), and Blood supplies only the SFZ parser ABI (`hem_sfz` in `engine/acoustic.blood` -> `audio.parse_sfz` from `engine/package.lock` Blood 0.0.23).

Exact paths tested:

1. **Direct WASM parser ABI (`hem_sfz`)** on `engine/engine.wasm` (and optional `HMP2_WASM_ALT` / `--wasm-alt` for cross-compiler Blood 0.0.23 vs 0.0.25+/0.0.30 checks).
2. **Production SFZ path** via `HEM_BIN`:
   `shared/daw.js` -> `ProjectIR` -> `hem render --strict` -> `rust/src/render_plan/sampler/acoustic.rs` (`expand`/`parse` via native `hem_sfz`) -> `rust/src/render_plan/sampler.rs::play(sfz=true)` -> Blood HMP2 `render_project` -> 48 kHz stereo PCM16 WAV.
3. **Production WAV-zones baseline** via the same pipeline with `params.sampler.zones` (`sampler.rs::play(sfz=false)`).

### Documented behavioral differences / boundaries

- **Velocity quantization and `f32` endpoint alignment (#35)** (`rust/src/render_plan.rs:782`, `rust/src/render_plan/sampler.rs:196`, `rust/src/render_plan/sampler.rs:409`): SFZ quantizes event velocity to MIDI steps `(vel * 127).round().max(1) / 127` and compares against exact `f64` `lo/127` / `hi/127` bounds (`sfz=true`). Explicit `zones` (`sfz=false`) matches continuous `ev.gain` (narrowed to `f32` in `render_plan.rs:782`) with zone bounds aligned to `f32` precision so exact `f64` endpoints `63/127` and `64/127` remain audible without blurring adjacent `f32` values or real gaps. (Note: `shared/daw.js` `.notes()` preserves full `f64`; only `.fromStrudel()` rounds to 6 decimals.) The test verifies `<= 1 LSB` audible parity at `63/127`, `64/127`, and `1.0` for both `f32`-matched and strict `f64` bounds (RMS > 0.01 at frames 240, 12240, and 24240; dominant freqs 250 Hz / 750 Hz), interior parity on strict `f64` bounds (`62/127`, `65/127`, `1.0`), and the real `63.6/127` gap where SFZ triggers `hivel=127` and continuous strict `f64` `zones` drops the note.
- **Loop opcodes** (`engine/acoustic.blood`, `rust/src/render_plan/sampler/acoustic.rs`): `hem_sfz` exports only `root`, `low`, `high`, `lovel`, `hivel`, `seq_length`, `seq_position`, `volumeDb`, and `samplePath`. Loop playback (`loop`, `loopStart`, `pingPong`) is verified on the `zones` production path, and SFZ with `loop_mode=loop_continuous` is asserted to match one-shot playback (no invented parity).
- **`default_path` migration (#15)**: `kit/` and `kit\\` normalize consistently to `kit/hit.wav` across Blood 0.0.23, 0.0.25 and 0.0.30; `../` is rejected with an SFZ/traversal validation error. Separator-less prefixes (`kit`, `kit_`, `a\\b`) auto-insert `/` on 0.0.23 (`kit/hit.wav`, asserted `maxLsb === 0`) and concatenate literally on the `0.0.25+` profile, including Blood 0.0.30 (`kithit.wav`, asserted missing-zone-file `RenderPlanError`). The harness detects and reports the active profile (`blood-0.0.23-auto-slash` vs `blood-0.0.25+-literal-concat`) while supporting both in the same run.
  - Historical data (base `8d1ce19`, Blood 0.0.23 vs 0.0.25): the change from auto-inserted slash to literal concatenation first appeared in 0.0.25. Blood 0.0.30 keeps that literal-concatenation behavior.
  - Note: Blood >= 0.0.27 retires the WASM allocator after a trap; all `blood_free` calls in `finally` blocks are wrapped in `try/catch` so cleanup cannot mask the original error.

## Running

```sh
export TMPDIR="$(mktemp -d "$HOME/.cache/hem28.XXXXXXXX")"
export HEM_BIN="$PWD/rust/target/release/hem"
bun tests/issue-28/sfz-compare.mjs
# Optional cross-compiler WASM comparison and JSON report:
# HMP2_WASM_ALT=/path/to/engine-0.0.30.wasm bun tests/issue-28/sfz-compare.mjs --json "$TMPDIR/report.json"
rm -rf "$TMPDIR"
```

Set `KEEP_TMP=1` to inspect generated synthetic WAVs, `.sfz` banks, `.js` song scripts, and rendered WAVs. If `HEM_BIN` is unset and `rust/target/release/hem` does not exist, direct WASM `hem_sfz` checks still run and the harness fails nonzero (`cli_hem_binary_present`) instead of silently skipping CLI checks. `readWavPcm16` enforces chunk bounds checks on both `fmt ` and `data` chunks.

## Notes

- All timing fields (`wallMs`, `compileMs`, `renderMs`) are single-shot smoke diagnostics, not heavy benchmarks.

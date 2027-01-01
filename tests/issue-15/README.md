# Issue #15 — Isolated Blood compiler DSP probe & comparator

Minimal, self-contained synthetic Blood fixture and shell/Bun comparator for comparing native `f32` DSP output from two isolated Blood compilers (`BLOOD_A` and `BLOOD_B`). It has no dependencies on `pkg/audio`, Rust, Node, npm, network, or daemons.

## Files

- `package.blood` — Zero-dependency Blood manifest (`caps: [.Fs, .Env, .Stdio]`).
- `probe.blood` — Native `f32` synthetic probe writing `4096` little-endian IEEE-754 `f32` samples (`16384` bytes) in four 1024-frame segments at `48000` Hz:
  1. `arith` (`0..1023`) — `+`, `-`, `*`, `/`, `abs`, `sqrt`, `exp`, soft saturation, clamping, and a rounding-sensitive residual term.
  2. `sine` (`1024..2047`) — phase-accumulated `440` Hz sine (`0..511`) followed by a `660` Hz + 2nd-harmonic exponentially decayed wave (`512..1023`).
  3. `impulse` (`2048..3071`) — sparse signed impulse train (`1.0`, `-0.75`, `0.5`, `-0.25`, `0.125`, `-0.0625`) through a 4-tap asymmetric FIR and soft clipper, preserving exact `0.0` silence between bursts.
  4. `recurrence` (`3072..4095`) — coupled 1-pole lowpass, damped 2-pole state-variable resonator, and exponential envelope feedback loop.
- `run.sh` — Copies sources into two separate temporary workspaces (`a/` and `b/`), isolates `--db`, `TMPDIR`, and `XDG_CACHE_HOME` per compiler, builds and executes both native binaries, and runs `compare.mjs`.
- `compare.mjs` — Bun ESM comparator rejecting wrong sizes, non-finite values, silent outputs, non-zero impulse gaps, cross-compiler tolerance violations, and oracle divergence against an independent JS `f64` reference.

## Usage

```sh
TMPDIR="$(mktemp -d "${HOME}/.cache/iv.XXXXXX")"
BLOOD_A=/path/to/compiler-a/blood \
BLOOD_B=/path/to/compiler-b/blood \
bash tests/issue-15/run.sh
rm -rf "$TMPDIR"
```

### Options

- `BLOOD_BUILD_MODE` — build mode flag passed to `blood build` (default: `--release`).
- `KEEP_TMP=1` — preserve isolated build directories and raw `.f32` outputs for inspection.
- `--exact` (or `TOL_EXACT=1`) — require bitwise equality (`maxAbs=0`, `rms=0`, `maxUlp=0`).
- `--max-abs N` (or `TOL_MAX_ABS`) — default `1e-6`.
- `--max-rms N` (or `TOL_MAX_RMS`) — default `1e-7`.
- `--max-ulp N` (or `TOL_MAX_ULP`) — default `16`.
- `--json PATH` (or `REPORT_JSON`) — write machine-readable comparison metrics.

## Tolerances & oracle

Cross-compiler defaults allow small libm/rounding differences (`maxAbs <= 1e-6`, `rms <= 1e-7`, `maxUlp <= 16`) while reporting exact bit-equality counts per segment. Both outputs are also checked independently against a JS `f64` reference oracle (`maxAbs <= 1e-4`, `rms <= 1e-5`) so identical broken/silent outputs cannot pass.

## Caveats

### Linux AArch64 comparison (Hemiola 973a3dd, Bun 1.5.0) — historical note

With `--release`, Blood 0.0.23 (`2104e071`) and 0.0.25 (`39b35b9a`)
matched on 3955/4096 samples. Arithmetic, impulse and recurrence were exact.
The harmonic sine segment failed the default 16 ULP limit: at index 861
the results were 8.6772934e-6 and 8.6779637e-6 (737 ULP). Segment maximum
absolute error was 5.96e-8, RMS 7.71e-9. Both passed the independent oracle.
The nonzero exit is intentional. This composite test does not identify a
specific compiler defect or establish audibility.

Separate engine check (historical 0.0.23 vs 0.0.25): in a disposable copy of
`engine/`, 0.0.25 rejects the 0.0.23 `.Blood` dependency pin. Run
`blood pkg update` **only in that copy** (audio commit `427981f4d5a5`),
then `blood check` and:

```sh
blood build engine.main --emit cdylib -o libhem_engine.so --frozen
blood build engine.main --target wasm32-unknown-unknown --emit cdylib -o engine.wasm --frozen
# From the repository root, with COPY set to the absolute disposable directory:
LD_LIBRARY_PATH="$COPY" HMP2_WASM="$COPY/engine.wasm" HEM_BIN="$PWD/rust/target/release/hem" bun tests/issue-21/run.mjs
bun tests/issue-15/sfz.mjs engine/engine.wasm "$COPY/engine.wasm"
```

The four filter checks passed (maximum native/WASM difference one PCM16
unit). SFZ `default_path=kit` plus `sample=hit.wav` changed from `kit/hit.wav`
to `kithit.wav`; `kit/` works consistently. Review existing banks before
migration. Keep the production pin unchanged.

### Blood 0.0.30 SFZ profile

Blood 0.0.30 keeps the same SFZ `default_path` behavior introduced in 0.0.25:
separator-less prefixes concatenate literally (`kit` + `hit.wav` ->
`kithit.wav`), while explicit `/` or `\\` prefixes normalize consistently
(`kit/hit.wav`). Traversal (`../`) is rejected.

`tests/issue-15/sfz.mjs` accepts the pair `[wasm_023, wasm_030]` (or any
`0.0.25+` WASM as the second argument): index 0 is treated as the legacy
0.0.23 auto-slash profile and index 1 as the `0.0.25+`/`0.0.30` literal
concatenation profile:

```sh
bun tests/issue-15/sfz.mjs engine/engine.wasm /path/to/engine_030.wasm
```

Blood >= 0.0.27 retires the WASM allocator after a trap, so the script frees
`a` and `b` in a `finally` block with individual `try/catch` guards to avoid
masking the original error.

- This probe tests compiler-level native `f32` arithmetic, transcendental functions (`sin`, `exp`, `sqrt`), impulses, and recurrences only; it does not build `engine/` or `pkg/audio`, nor does it test WebAssembly parity, SFZ/SF2, HMP2 packing, or real-audio listening.
- `run.sh` isolates `--db`, `TMPDIR`, `XDG_CACHE_HOME`, and source copies while leaving `HOME` intact so wrapper toolchains can resolve relative installs.

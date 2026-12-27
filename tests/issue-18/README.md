# Issue #18 — Synchronized Listening Variants CLI

Standalone Bun CLI ([listening-variants.mjs](./listening-variants.mjs)) for building synchronized, loudness-matched PCM16 WAV listening excerpts with **real pre-roll** from source audio, verified with `hem analyze`.

## Usage

```sh
HEM_BIN=/path/to/hem bun tests/issue-18/listening-variants.mjs \
  --variant ref=/path/to/ref.wav \
  --variant cand=/path/to/candidate.wav \
  --start 12.0 \
  --duration 4.0 \
  --out "$TMPDIR/listening-pack"
```

### Options

- `--variant <label>=<path.wav>` (required, repeatable, at least 2): input PCM16 mono or stereo WAV. Labels match `[A-Za-z0-9][A-Za-z0-9._-]{0,63}` and must be unique.
- `--start <sec>` (required): start of the target excerpt in the source timeline.
- `--duration <sec>` or `--end <sec>` (exactly one required): length or end timestamp of the target excerpt.
- `--out <dir>` (required): destination directory. Refuses to overwrite any existing output file or `manifest.json`.
- `--preroll <sec>` (default `5`): real audio duration taken from `[start - preroll, start)` of each source. Fails if the source has insufficient preceding audio (never pads with silence).
- `--target-lufs <lufs>` (default: quietest variant's measured LUFS): constant linear gain target. Default avoids boosting.
- `--max-lufs-diff <lu>` (default `0.3`): maximum allowed pairwise integrated loudness spread (strictly `<` limit) verified via `hem analyze`.
- `--max-true-peak-db <dbtp>` (default `-0.1`): maximum allowed estimated true peak on every output WAV.
- `--emit-mono`: for stereo inputs, also write synchronized mono fold-down WAVs (`<label>.mono.wav`) and check clipping and true peak.
- `--json`: print the manifest JSON to stdout.

Environment variables:
- `HEM_BIN`: path to the `hem` binary (defaults to `hem`).
- `TMPDIR`: base directory for temporary staging files.

## Guarantees

- **Synchronization**: extracts the exact same sample frame range `[startFrame - prerollFrames, endFrame)` from every source. Requires matching sample rates and channel counts.
- **Loudness matching**: applies only a single constant linear gain multiplier per variant (no peak-only normalization, EQ, compression, or limiting) and verifies output integrated loudness spread `< maxLufsDiff` via `hem analyze`.
- **Clipping & true peak**: rejects any output with `clippedSamples > 0` or estimated `truePeakDb > maxTruePeakDb`, even when sample clipping is zero.
- **Source preservation & atomicity**: opens sources read-only, verifies SHA-256 hashes before and after processing, stages outputs in `TMPDIR`, and writes exclusively (`wx`) only after all checks pass.

## Self-Test

```sh
HEM_BIN=/path/to/hem TMPDIR="$(mktemp -d "$HOME/.cache/iv.XXXXXX")" bun tests/issue-18/self-test.mjs
```

The self-test generates original synthetic stereo and mono WAVs with localized impulse markers, checks 0-sample marker timing, real 5s pre-roll fidelity, `< 0.3 LU` spread via `hem analyze`, mono fold-down, source immutability, no-overwrite behavior, clipping rejection, zero-clipping inter-sample true-peak rejection, and malformed/mismatched input handling.

## Caveats

- Supports PCM16 mono and stereo WAVs (`4000..384000 Hz`).
- True peak reported by `hem analyze` is a 4x, 16-tap Blackman-windowed-sinc FIR estimate, not a standards-certified meter.
- Integrated loudness matching is measured across the full synchronized slice (pre-roll plus target excerpt).
- Objective metrics verify alignment and levels only; they do not substitute for human auditioning.

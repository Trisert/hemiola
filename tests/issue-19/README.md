# Issue #19: Keyed Sidechain, Mute/Solo/Stem Gating, Envelope Timing, and Automation Boundaries

Deterministic standalone Bun regression runner covering keyed sidechain behavior,
mute/solo/stem exclusion, absent/invalid keys, envelope attack/release timing,
tap order, and clicks at automation boundaries.

## Command

```sh
HEM_BIN="$PWD/rust/target/release/hem" bun tests/issue-19/run.mjs
```

Optional: `--json <path>` writes the machine-readable report. No Node, npm,
builds, network, daemon, or committed binary fixtures are used; synthetic mono
PCM16 WAV stimuli are generated inside `TMPDIR`.

## What Is Tested

### Part A — Direct `engine/engine.wasm` (synthetic HMP2, float32)

- Bit-exact determinism on identical HMP2 inputs.
- Channel flag probe (`0`, `4` LP, `16` HP, `32` BP, `64` sidechain, `128` autoPan)
  and `lib/hmp2.mjs` `validateHmp2` parity check against a valid sidechain HMP2.
- Automation boundary clicks on channel gain (`param 0`) and pan (`param 1`):
  step (`curve = 2`) at page boundary `4096` and mid-block `6000` vs linear ramp
  (`ramp = 480`), plus HMP2 v1 vs v2 single ramp without prior anchor.

### Part B — Native Blood DSP 2.9 (`HEM_BIN`: `shared/daw.js` → ProjectIR → Rust pack/render → PCM16 WAV)

- Packing & validation: `source:'missing'`, self sidechain, out-of-range `depth`
  and `release`, `unison` key (selects physical voice `0`), `unison` target
  (both physical voice `0` and clone `1` retain sidechain), `shared/daw.js`
  channel `mute`/`solo` handling, and bit-exact render determinism.
- Mute/solo/stem/absent matrix (14 cases, hard-panned target L / key R,
  `master.bypassComp: true`, `master.fade: false`): absent (zero) key, silent
  fader (`-80 dB`), audible key (`-6 dB`), key muted, target muted, target soloed
  with unsoloed key, both soloed, key soloed only, mute-overrides-solo on target
  and key, third-channel solo, `stem = 0` (with and without solo on both), and
  `stem = 1`.
- Envelope timing & detector: 1-frame `key_prev` lag, fixed attack
  (`coeff = 0.005195`, τ ≈ 4.00 ms, 10–90% = 8.79 ms), release (`0.005`, `0.02`,
  `0.2` s), rectified `|key| * 4` detector on 100 Hz sine vs DC (peak `0.25`),
  and event-based `kick` synth key at `-80 dB` fader.
- Tap order: key capture with `drive = 1.0, gainDb = -80` vs clean key
  (`0 dB`), and target with `drive = 1.0` compared to post-insert fader ducking
  vs pre-insert ducking.
- Sidechain + gain automation (`step` at `12000`, linear ramp `18000..24000`
  crossing `128`- and `4096`-frame boundaries).

## Key Results (9/9 checks passed)

- Mute/solo/stem/absent matrix (14/14): active cases match `engine/hmp2.blood`
  within `1 LSB`; excluded/absent cases match the dry control by `0 LSB`.
- Attack/release & lag: frame `1000` unducked, frame `1001` first ducked;
  `attackTauMs = 4.000 ms`, `releaseTauMs = 5.000 / 20.000 / 200.000 ms`
  (`release90Ms = 11.521 / 46.063 / 460.458 ms`), max error `1 LSB`.
- Rectified sine detector (`100 Hz`, peak `0.25`): `steadyEnvMean = 0.8200`
  (vs `1.0000` for DC), `min = 0.7909`, `max = 0.8481`, `ripplePP = 0.0572`,
  max error `1 LSB`.
- Synth `kick` at `-80 dB` fader ducks target to `0.02711` (`1 LSB` vs model);
  muted kick matches dry control (`0 LSB`).
- Tap order: key diff = `0 LSB` (pre-insert, pre-fader); target diff vs
  post-insert fader model = `1 LSB` (vs `0.3271` max / `0.0677` RMS against
  pre-insert ducking).
- Automation boundaries: linear ramps are smooth across `128`- and `4096`-frame
  boundaries (WASM gain ramp max jump `0.000781`, pan ramp max jump `0.001636`,
  v1 vs v2 diff `0`); step changes jump instantaneously (WASM gain `0.250001` /
  `0.375001`, pan `0.500002`, native combo `0.124482`).

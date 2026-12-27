# Issue #24 — Incremental Subgraph Caching Measurement (Nested Buses, Shared Sends, Sidechain Keys)

Base commit: `8d1ce19`.

This harness measures incremental caching of independent nested bus subgraphs on a synthetic 6-channel, 6-bus, 3-send, 17-node HMP2 v2 DAG at 48 kHz (default 12,000 frames / 0.25 s).

## Real Blood WASM vs Simulated Boundaries

| Boundary | Status | Notes |
| --- | --- | --- |
| Voice synthesis (`render_events`) | **Real Blood WASM** | Loaded from `HMP2_WASM` or `engine/engine.wasm` to synthesize per-channel PCM. |
| Full-mix HMP2 v2 validation | **Real packer/validator** | `lib/hmp2.mjs` (`packHmp2` + `validateHmp2`), patched with sidechain flag bit `64` (`+52` 1-based key, `+54` Q16 depth, `+56` release coeff). |
| Full-mix HMP2 v2 render (`render_project`) | **Real Blood WASM if exported** | Runs automatically when `HMP2_WASM` exports `render_project`; reports `unavailable` if the WASM module only exports `render_events`. |
| Nested bus subgraph cache & DSP | **Simulated (JS)** | Content-addressed DAG cache mirroring `engine/routes.blood`, `engine/mix.blood`, and `engine/hmp2.blood` (SVF lowpass, `tanh7` drive, RMS bus comp, shared sends, sidechain `key_prev` ducking, master glue comp + soft limiter). |
| Native CLI (`HEM_BIN pack --strict`) | **Optional** | Runs only when `HEM_BIN` is set; uses an isolated temp dir with no daemon started. |

## Measured Topology (17 Nodes)

- **Channels (6):** `kick` (`drums`, sidechain key), `snare` (`drums`, reverb + delay sends), `bass` (`low`, sidechain-keyed by `kick`), `pad` (`pads`, reverb + chorus sends), `lead` (`leads`, delay send), `sfx` (`sfx`, independent).
- **Nested buses (6, child-before-parent):** `drums → master`, `low → music`, `pads → music`, `leads → music`, `music → master`, `sfx → master`.
- **Shared sends (3):** `reverb`, `delay`, `chorus`. In `engine/mix.blood`, sends tap post-fader, post-pan channel outputs (`xl, xr`), not bus outputs, so editing a bus leaves shared sends cached.
- **Master (2):** `master:sum`, `master:stage` (matches Blood `render_staged` premaster cache boundary in `rust/src/engine.rs`).

## Scenarios & Expected Recomputed Nodes

| Scenario | Change | Recomputed | Cache Hits | Parity vs Cold |
| --- | --- | ---: | ---: | --- |
| `nested_bus_edit` | `pads` cutoff `3200→1400 Hz`, pan `-0.15→0.25` | 4 / 17 | 13 | 0 mismatched (`maxAbsDiff = 0`) |
| `shared_send_edit` | `delay` cutoff `4000→1200 Hz`, return `0.45→0.65` | 3 / 17 | 14 | 0 mismatched (`maxAbsDiff = 0`) |
| `master_edit` | `masterGain 1.0→0.72`, `compThresholdDb -12→-20` | 1 / 17 | 16 | 0 mismatched (`maxAbsDiff = 0`) |
| `sidechain_key_edit` | `kick` gain `0.9→0.45` (cross-bus invalidates `bass`) | 7 / 17 | 10 | 0 mismatched (`maxAbsDiff = 0`) |
| `channel_with_send_edit` | `pad` gain `0.65→0.35` (invalidates `reverb` + `chorus`) | 7 / 17 | 10 | 0 mismatched (`maxAbsDiff = 0`) |
| `warm_noop` | No change | 0 / 17 | 17 | 0 mismatched (`maxAbsDiff = 0`) |

A negative control (`trackSidechain: false`) verifies that omitting the cross-bus sidechain dependency edge leaves stale samples vs cold PCM.

## Run (Coordinator)

```sh
bun tests/issue-24/run.mjs
# Optional full HMP2 Blood WASM + native CLI:
HMP2_WASM=/path/to/hmp2.wasm HEM_BIN=/path/to/hem bun tests/issue-24/run.mjs
```

## Caveats

- Because `engine/engine.wasm` may export only mono `render_events` and Blood `render_project` does not expose per-bus subgraph caching hooks, the incremental node cache is a clearly labeled JS simulation fed by real Blood WASM voice PCM.
- Sidechain key semantics match `engine/hmp2.blood` (`key_prev`, previous frame's channel mono voice sum before bus routing).
- This session did not build binaries, start daemons, or run heavy benchmarks; the coordinator runs `bun tests/issue-24/run.mjs`.

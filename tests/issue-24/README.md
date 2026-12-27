# Issue #24 — Experimental Nested-Bus Subgraph Caching Harness

Base commit: `8d1ce19`.
Scope: **experiment** (`tests/issue-24` only — no production Rust/Blood per-bus subgraph cache is implemented on this branch).

## Real Blood WASM Path vs Simulated DAG Cache

This harness requires both:
- A real Blood WASM module (`HMP2_WASM`, default `engine/engine.wasm`) exporting `memory`, `blood_alloc`, `render_events`, `render_project`, and `render_staged`.
- A real native Rust CLI binary (`HEM_BIN`). Missing/unset `HEM_BIN` or missing `HMP2_WASM` fails immediately (never reports `ok: true`).

| Layer | Real or Simulated | What is executed |
| --- | --- | --- |
| `shared/daw.js` → Rust `hem pack --strict` → HMP2 v2 | **Real** | Packs a 6-channel, 6-nested-bus, 3-shared-send, sidechain-keyed project (`// @hemiola 2`) including mute/solo and master compressor bypass variants, validated with `validateHmp2`. |
| Blood WASM `render_project` & `render_staged` | **Real** | Renders every Rust-packed HMP2 v2 variant through `render_project` (cold) and `render_staged` (`mode=1` premaster capture, `mode=2` premaster replay). Checks bit-exact cold parity (`mismatchedSamples === 0`) for master-only edits (`master_edit`, `master_bypass_edit`) and verifies stale-replay divergence for non-master edits (nested bus, shared send, sidechain key edit/mute/solo, channel-with-send). Checks full-mix no-sidechain controls in Blood WASM for base ducking, kick mute, and solo excluding kick (stem renders skip non-stem channels in `engine/hmp2.blood`, omitting sidechain keys). |
| 17-node per-bus/send/sidechain DAG cache | **Simulated (JS)** | Content-addressed JS DAG cache fed by real Blood `render_events` mono voice PCM (using `eventGain`, not a hardcoded gain). Tracks channel `mute`, `solo`, effective `hasSolo` audibility, and sidechain source `mute`/`solo` flags in `keyDigest`. Includes negative controls proving stale ducking when sidechain PCM or source mute/solo flags are omitted. **Not** Blood-vs-JS full-mix DSP parity and **not** a production Rust/Blood subgraph cache. |

## Scenarios

### Real Rust Pack → Blood WASM (`realBloodPath`)
- `nested_bus_edit`: `pads` insert cutoff/pan change → premaster replay MUST diverge from cold.
- `shared_send_edit`: `echo` delay time/feedback/mix change → premaster replay MUST diverge from cold.
- `master_edit`: `master` gainDb/comp/ceilingDb change → `render_staged(mode=2)` replaying `basePremaster` achieves bit-exact cold parity.
- `master_bypass_edit`: `master.bypassComp: true` + gainDb change → `render_staged(mode=2)` replaying `basePremaster` achieves bit-exact cold parity.
- `sidechain_key_edit`: `kick` vel `0.95→0.25` (pre-fader `key_prev`) → mix changes; premaster replay diverges.
- `sidechain_key_mute_edit`: `kick` `mute: true` → mix equals no-sidechain muted control (`mismatchedSamples === 0`); premaster replay diverges.
- `sidechain_key_solo_edit`: `bass` + `sfx` `solo: true` (`kick` silenced via solo while `bass` remains audible) → mix equals no-sidechain solo control (`mismatchedSamples === 0`); premaster replay diverges.
- `channel_with_send_edit`: `pad` gainDb `-12` → mix changes; premaster replay diverges.

### Simulated JS DAG Cache (`simulatedDagCache`)
- Same 7 topology mutations (including `sidechain_key_mute_edit` and `sidechain_key_solo_edit`), asserting exact expected recomputed node counts, 0 mismatched samples vs cold JS eval, audible delta vs base, and 0 recomputed nodes on warm noop.
- Negative controls:
  - `omitSidechainKeyPcm`: omitting source PCM digest leaves stale ducking on `sidechain_key_edit`.
  - `omitSidechainKeyMute`: omitting source mute/solo flags leaves stale ducking on `sidechain_key_mute_edit`.
  - `omitSidechainKeySolo`: omitting source mute/solo flags leaves stale ducking on `sidechain_key_solo_edit`.

## Run

```sh
PATH=$HOME/.cache/hem-bun150:/usr/bin:/bin \
TMPDIR="$(mktemp -d ~/.cache/iv.XXXXXX)" \
HEM_BIN="$HOME/hem-next-four/rust/target/release/hem" \
HEMIOLA_ROOT="$PWD" \
bun tests/issue-24/run.mjs
```

No builds, network access, or daemons are required.

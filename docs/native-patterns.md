# Native Patterns Contract (`nativePatternVersion: 1`)

**Backend decision pending.** The current Rust host is the compatibility
reference. The wire format and timing rules also apply to a prospective
Blood evaluator. Before selecting a backend, run the same v1/v2 fixtures
through PsychoScript's native Blood implementation, compare limits, errors,
events and PCM, and verify session restore. A VM replacement alone does
not replace the CLI, MCP server, session manager, sample preparation or
ProjectIR validation. The existing host remains the rollback path.

> **Status:** Design contract (not yet implemented in this checkout). It is **versioned and opt-in**. Legacy v1 song scripts, current v2 ProjectIR v1 (`steps`, `notes`, `fromStrudel`), and HMP2 v1/v2 binary layouts remain unchanged.

This document specifies a bounded, deterministic, data-only pattern contract for future native Rust lowering into ProjectIR v1 notes (or directly into HMP2 events) without executing arbitrary JavaScript callbacks. It also audits the current v1/v2 pipeline and session APIs.

---

## 1. Current v1 / v2 State & Audit Findings

| Layer | Current behavior | Source |
|---|---|---|
| Legacy v1 script | Opt-out default. Flattens Strudel exports into top-level scope, requires `title`, `tempo`, `durationSec`, `tracks`, queries `pat.queryArc(0, durationSec * tempo / 240)`, emits Song JSON (`events[]`). | `rust/src/song.rs:13-17`, `rust/src/song.rs:212-219`, `rust/src/converter.js:1-178` |
| v2 opt-in & globals | Triggered by `// @hemiola 2` or non-comment `daw.project(`. Only `daw`, `strudel`, and `music` are injected. | `rust/src/song.rs:13-17`, `rust/src/song.rs:144-146` |
| ProjectIR v1 validation | Accepts only `irVersion: 1`. Checks required fields, strict JSON integers (rejects float-encoded `2.0`), finite numbers, `vel` in `0..=1`, `dur > 0`, `beat >= 0`, send/bus/channel/pattern refs, and non-decreasing automation `bar`. Unknown fields are ignored. | `rust/src/ir.rs:40-48`, `rust/src/ir.rs:226-589` |
| DSL pattern builders | `steps(ch, str, opt?)` (16th grid, `bars * 16` chars), `notes(ch, arr)` (explicit beats/dur/pitch), and `fromStrudel(ch, pat, opt?)` (materializes `pat.queryArc(0, bars)` into `patterns.<name>.notes`). | `shared/daw.js:390-600` |
| Legacy event bridge | `ir_to_song()` maps v2 IR to v1 Song JSON (`events[]`) for `hem events`, JSON export, browser previews, and `session.song`. Validates IR, expands playlist/repeats/groove, enforces 65,536 events, ignores sends/buses/master/automation. | `rust/src/bridge.rs:80-189` |
| Native render packing | `pack_project()` runs `instruments::resolve` → `unison::expand` → `RenderPlan::from_ir` → `expression::prepare` → optional `sampler::prepare` → `plan.pack()` → `routing::append` → `electronic::apply` → optional PCM sample planes (`0x04` dense / `0x08` paged). | `rust/src/render_plan.rs:1022-1071` |
| HMP2 v1 vs v2 | Header `version` is `1` unless buses, delay `cutoff`, or channel ADSR/echo (`attack`, `decay`, `sustain`, `release`, `delay`, `delayFeedback`, `delayMix`) are present, in which case `routing::append` upgrades to `2`. | `rust/src/routing.rs:503-544`, `rust/src/render_plan.rs:1316-1317` |
| Session & MCP APIs | `compile_session()` stores `(song, Option<ir>)` (`None` for v1, `Some` for v2). `song_script` compiles with `strict: false`; `song_patch` applies atomic literal edits (`MAX_EDITS = 16`) with `rev`/`sourceHash` guards and `strict: true`. `song_validate` packs v2 plans without mutating state. `song_inspect` `view: "channels"` requires v2 `ir`; `view: "events"` reads legacy-bridge `song.events` in `[bar * sec, (bar + bars) * sec)`. Renders repack v2 IR on every call and key the PCM cache on `blake3::hash(packed)`. | `rust/src/sessions.rs:318-355`, `rust/src/sessions.rs:451-454`, `rust/src/sessions/compact.rs:13-113`, `rust/src/sessions/edit.rs:3`, `rust/src/agent.rs:17-27` |

### Notable gaps / discrepancies found in current code

1. **Doc vs code limits:** `docs/ENGINE_V2.md` still lists older HMP2 v1 bounds (`frames: 1..28_800_000`, `channel_count: 1..16`, `buses: 0..16`). Current Rust code enforces `MAX_FRAMES = 43_200_000` (900 s @ 48 kHz), `1..=256` channels, and `MAX_BUSES = 128` (`rust/src/render_plan.rs:9`, `rust/src/render_plan.rs:535`, `rust/src/render_plan.rs:1318-1324`, `rust/src/routing.rs:4`, `rust/src/sessions.rs:17`).
2. **Unchecked pattern-local bounds:** `rust/src/ir.rs:424-425` checks `beat >= 0` and `dur > 0`, but does **not** reject notes with `beat >= pattern.bars * 4` or `beat + dur > pattern.bars * 4`. They are only dropped if `start0 >= durationSec` or `start_f >= frames` (`rust/src/render_plan.rs:696`, `rust/src/render_plan.rs:765`).
3. **Meter mismatch:** `shared/daw.js:187-190` rejects non-`[4,4]` `meta.timeSig`, whereas `rust/src/ir.rs:265-277` accepts any two positive integers; `rust/src/render_plan.rs:1157-1160` ignores non-`[4,4]` and always expands 1 bar = 4 beats.
4. **`fromStrudel` span clamping & order:** `shared/daw.js:513-518` prefers `hap.whole || hap.part` and clamps both ends to `[0, bars]` without splitting across cycles. Vendored Strudel `every(2, (x) => x.rev())` reverses cycle `0` (not cycle `1`) and emits reversed notes in descending beat order; sorting happens later in `render_plan.rs:774` and `bridge.rs:181`.
5. **Groove gain clamping discrepancy:** Base event gain `vel * clip_gain * accent` errors if outside `0..=1.25` (`rust/src/render_plan.rs:716-720`). When `groove.humanizeGain > 0`, `render_plan.rs:762` clamps to `0.001..=1.25`, while `bridge.rs:157` only floors at `0.001` (no upper clamp).
6. **Seeds are channel-scoped today:** HMP2 Event offset `+20` holds a `u32` event seed, currently computed as `hash_seed(ch_id).wrapping_add(idx)` (with `0` mapped to `1`) in `rust/src/render_plan.rs:771-772`. Groove humanization also derives from `hash_seed(ch_id)` (`rust/src/render_plan.rs:745`). Neither ProjectIR v1 nor `shared/daw.js` exposes a per-note or per-pattern seed override.
7. **Studio edits operate on materialized arrays:** `daw.edit(ops)` (`shared/daw.js:24-56`) matches `remove` by array `index`, `ch`, `midi`, `freq`, and `Math.abs(n.beat - op.beat) <= 1e-6`, and `move` by playlist `index`. Changing a generator can invalidate indices.
8. **`song_script` vs `song_patch` strictness:** `song_script` allows `capabilities.ignored` entries (`sessions.rs:319`), while `song_patch` rejects them (`sessions/compact.rs:25`). A native pattern implementation must keep strict rejection consistent across `song_validate`, `song_script`, `song_patch`, `hem check`, and `hem pack`.

---

## 2. Opt-In Contract & Compatibility Boundaries

- **Opt-in trigger:** A pattern uses native evaluation **only** when it declares `"nativePatternVersion": 1` and `"expr": <Node>`.
- **Mutual exclusion:** A pattern MUST NOT supply both `expr` and `notes` (reject as ambiguous). Patterns without `nativePatternVersion` continue as existing ProjectIR v1 `{ bars, notes }`.
- **IR compatibility:** Lowering produces standard ProjectIR v1 notes (`{ ch, beat, dur, midi, freq, vel, accent }`) inside `patterns.<name>.notes` — preserving `irVersion: 1`, `hem plan`, `bridge.rs`, `daw.edit`, and HMP2 v1/v2 packing without breaking existing clients.
- **Session integration:** When a native pattern is compiled, `Session.ir` should store the lowered ProjectIR v1 notes (for `bridge.rs`, `song_inspect`, and `render_plan.rs`). If the source AST is retained for inspection, keep it bounded within the existing 64 MiB global project budget (`rust/src/sessions.rs:186-188`).
- **Determinism:** Evaluation is pure, single-pass, integer/rational, and side-effect free. Identical input JSON always produces byte-identical lowered notes and HMP2 output.

---

## 3. Data Model (Closed AST, No Callbacks)

All nodes are plain JSON objects with a required string `kind`. Unknown fields on `nativePatternVersion: 1` nodes are **rejected** (stricter than `ir.rs`'s unknown-field ignore policy for v1).

### Pattern container

```json
{
  "bars": 2,
  "nativePatternVersion": 1,
  "expr": { "kind": "seq", "items": [{ "kind": "rest" }] }
}
```

### Node kinds

| `kind` | Fields | Meaning |
|---|---|---|
| `rest` | _(none)_ | Silence for the current slot `[s0, s1)`. |
| `atom` | `ch` (required), one of `note` \| `midi` \| `freq` (optional; omit all for drum hit), `vel?` (`0..=1`, default `0.9`), `accent?` (`bool`, default `false`), `tie?` (`bool`, default `false`), `seed?` (`u32`, default `0`) | Emits one event spanning its slot. |
| `seq` | `items` (array of `Node`, `len >= 1`) | Splits current slot `[s0, s1)` into `items.length` equal sequential sub-slots. |
| `stack` | `items` (array of `Node`, `len >= 1`) | Evaluates every child concurrently over the same slot `[s0, s1)`. |
| `rev` | `body` (`Node`) | Mirrors emitted events within the node's own slot `[s0, s1)`: `[a, b)` → `[s0 + s1 - b, s0 + s1 - a)`. |
| `every` | `period` (`int >= 1`), `offset?` (`int >= 0`, default `0`), `transform` (`Transform`), `body` (`Node`) | Applies `transform` when `cycleIndex % period === offset % period`. Matches vendored Strudel's `offset = 0` convention (cycle `0` triggers first). |
| `pick` | `seed` (`u32`, required), `items` (array of `Node`, `len >= 1`) | Deterministically selects `items[hash(seed, cycleIndex, slotPath) % items.length]`. |

### Closed `Transform` enum

| `op` | Fields | Effect |
|---|---|---|
| `rev` | _(none)_ | Equivalent to wrapping `body` in `{ "kind": "rev" }`. |
| `fast` | `factor` (`int >= 1`) | Compresses `body` to repeat `factor` times inside the slot (capped by event limit). |
| `slow` | `factor` (`int >= 1`) | Evaluates `body` over `factor` cycles, clipped to the active cycle window. |
| `transpose` | `semitones` (`int`) | Adds to `midi` (or multiplies positive `freq` by `2^(semitones/12)`). No-op on drum hits (`midi: null, freq: 0`). |
| `gain` | `factor` (`finite >= 0`) | Multiplies event `vel`, clamped to `0..=1`. |
| `seed` | `value` (`u32`) | Overrides default event `seed` for descendant atoms lacking an explicit `atom.seed`. |

> Arbitrary functions, closures, `queryArc` objects, and dynamic predicates are **not** part of this enum and MUST be rejected by the native evaluator.

---

## 4. Semantics

- **Units:** 4/4 only (`1 bar = 1 cycle = 4 beats`). Internal time uses exact reduced rationals `(num: i128, den: i128)` with `den > 0` in cycles (`[0, bars)`). Lowering outputs `beat = begin * 4` and `dur = (end - begin) * 4`. At 48 kHz, HMP2 converts `start_frame = floor(start_sec * 48000)` and `length = ceil(dur_sec * 48000).max(1)` (`rust/src/render_plan.rs:765,770`). Pitch: `note`/`midi` → `midi: number, freq: 0`; `freq` → `midi: null, freq: f`; drum hit → `midi: null, freq: 0`.
- **Half-open intervals:** Patterns evaluate over integer cycles `c ∈ [0, bars)`. Every slot and event is half-open `[begin, end)` with `begin < end`. Zero-length intervals (`end <= begin`) are dropped. Matches `start_f >= frames` clipping (`rust/src/render_plan.rs:765`) and `song_inspect` bar queries (`rust/src/sessions/compact.rs:94-95`).
- **Clipping:**
  - Pattern-local: each atom is clipped to `[max(s0, c), min(s1, c + 1))`; spans outside `[0, bars)` or with `end <= begin` are dropped.
  - Render-time: playlist expansion retains current behavior — drop events where `start0 >= durationSec` or `start_f >= frames`; events starting inside `[0, frames)` whose `length` crosses `frames` remain emitted and Blood truncates audio output at `frames`.
- **Ties:** Adjacent atoms do **not** auto-merge. An atom with `"tie": true` extends the previous note **on the same channel** only if `prev.end == cur.begin` (exact rational equality) and `ch`, `midi`, `freq`, and `accent` all match; otherwise it emits a separate onset. Track the last open note **per channel** (not only the globally last emitted note) so interleaved `stack` layers tie correctly. Velocity remains the first note's velocity.
- **Stable ordering:**
  1. Emission order: cycles `0..bars-1`, `seq` left-to-right, `stack` in declared index order.
  2. Canonical lowered order (exact rational comparison before `f64` conversion): ascending `(beat, dur, ch, midi ?? -1, freq, emissionIndex)`.
  3. Downstream HMP2 packing (`rust/src/render_plan.rs:627,774`) sorts clips stably by `bar` (`total_cmp`), expands repeats `0..repeat` and `notes` order, then stably sorts events by `frame` (`sort_by_key`).
- **Explicit seeds:**
  - `atom.seed` (if provided and nonzero) overrides `transform.seed` and any auto-derived event seed for HMP2 Event offset `+20` (`u32`). Passing it through HMP2 requires preserving an optional per-note `seed` field in the lowering path (not yet supported in `ir.rs`/`render_plan.rs` today).
  - When omitted or `0`, fall back to current deterministic seed `hash_seed(ch_id).wrapping_add(idx)` with `0 -> 1` (`rust/src/render_plan.rs:95-101,771-772`).
  - `pick.seed` is a **structural** seed separate from DSP event seed and channel groove seed. Reference hash: FNV-1a 32-bit over `seed` XORed into offset basis `2166136261` fed UTF-8 `"{cycle}:{slotPath}"`, modulo `items.length` (e.g. `c0/1` for cycle 0, `seq` index 1; `stack` uses `+i`; `rev` appends `R`; `pick` appends `?idx`). Never use `Math.random()` or unseeded `rand`.
- **Errors (fail fast, no silent fallback):** Emit structured `{ kind, path, message }` (matching `ir.rs` / `hem check` conventions) for:
  - unsupported `nativePatternVersion`, unknown `kind`, unknown `transform.op`, or unknown fields;
  - both `expr` and `notes` present on one pattern;
  - non-integer or float-encoded integer (e.g. `2.0`) where JSON integer is required (`period`, `offset`, `fast.factor`, `slow.factor`, `semitones`, `seed`, `bars`);
  - out-of-range values (`bars < 1`, `period < 1`, `offset < 0`, `factor < 1`, `vel` outside `0..=1`, `freq < 0`, non-finite numbers);
  - empty `items` array, unknown `ch`, invalid `note` string, or rational denominator overflow;
  - any function, callback, or `queryArc` object inside `expr`;
  - any resource limit violation (reporting the limit name and actual count).

---

## 5. Resource Limits

| Limit | Current enforced value | Source | Proposed `nativePatternVersion: 1` cap |
|---|---|---|---|
| Source script bytes | `1_000_000` (guest) / `1_048_576` (CLI/session) | `rust/src/song.rs:120`, `rust/src/sessions.rs:13` | unchanged |
| Guest runtime limits | `timeout_ms: 8000`, `max_output_bytes: 4_000_000`, `max_source_bytes: 4_000_000` | `rust/src/song.rs:133-139` | N/A for pure native AST |
| Daemon / MCP request line | `7 * 1024 * 1024` bytes | `rust/src/daemon.rs:18`, `rust/src/mcp.rs:47` | unchanged |
| Channels | `1..=256` | `rust/src/render_plan.rs:535`, `rust/src/render_plan/unison.rs:5` | unchanged |
| Buses (HMP2 v2) | `0..=128` | `rust/src/routing.rs:4` | unchanged |
| Playlist clip `repeat` | `1..=65_536` | `rust/src/render_plan.rs:647` | unchanged |
| Expanded events / notes | `65_536` | `rust/src/render_plan.rs:7`, `rust/src/render_plan/unison.rs:12`, `rust/src/bridge.rs:121` | `<= 65_536` per project |
| Automation points | `65_536` | `rust/src/render_plan.rs:8`, `rust/src/render_plan/unison.rs:14` | unchanged |
| Output frames / duration | `1..=43_200_000` frames (`900.0 s` @ 48 kHz) | `rust/src/render_plan.rs:9`, `rust/src/sessions.rs:17` | unchanged |
| Session budgets | `64` sessions, `16` snapshots/session, `32 MiB` snapshots, `64 MiB` global project, `128 MiB` PCM cache | `rust/src/sessions.rs:14-18`, `rust/src/sessions.rs:186-188` | unchanged |
| AST nesting depth | _(none — JS stack)_ | — | `max_depth = 32` |
| AST total nodes per pattern | _(none)_ | — | `max_nodes = 4_096` |
| Node evaluations per project | _(none)_ | — | `1_000_000` including rests and repeats; charge before descent |
| `fast` / `slow` factor | _(none)_ | — | `1..=64` |
| Rational denominator | _(float)_ | — | checked `i128` (`den <= 1_000_000_000`) |

---

## 6. Verified Examples

All examples below were verified with Node v26.8.2 against a rational reference evaluator matching Section 3–4, and parity-checked against repo `shared/daw.js` + `rust/guest/daw-guest.js` where equivalent.

### 6.1 Rests and nested subdivisions (`bars: 1`)

```json
{
  "bars": 1,
  "nativePatternVersion": 1,
  "expr": {
    "kind": "seq",
    "items": [
      { "kind": "atom", "ch": "lead", "note": "c4" },
      { "kind": "seq", "items": [
        { "kind": "atom", "ch": "lead", "note": "e4" },
        { "kind": "atom", "ch": "lead", "note": "g4" }
      ] },
      { "kind": "rest" },
      { "kind": "atom", "ch": "lead", "note": "a4" }
    ]
  }
}
```

Output (`beat`, `dur` exact rationals in beats):
`lead` `(0, 1, midi=60)`, `(1, 1/2, midi=64)`, `(3/2, 1/2, midi=67)`, `(3, 1, midi=69)` (`vel=0.9`, `freq=0`, `seed=0`).

Exact triplet subdivision (`bars: 1`, `seq([seq([c4, d4, e4]), rest])`):
`lead` `(0, 2/3, midi=60)`, `(2/3, 2/3, midi=62)`, `(4/3, 2/3, midi=64)` → at 120 BPM / 48 kHz: frames `(0, 16000)`, `(16000, 16000)`, `(32000, 16000)`.

### 6.2 Reversal (`bars: 1`)

Wrapping Example 6.1's `expr` in `{ "kind": "rev", "body": <6.1 expr> }` mirrors every sub-slot within `[0, 1)` and emits in ascending beat order:
`lead` `(0, 1, midi=69)`, `(2, 1/2, midi=67)`, `(5/2, 1/2, midi=64)`, `(3, 1, midi=60)`.

### 6.3 `every` (`bars: 2`, `period: 2`, `offset: 0`, `rev`)

```json
{
  "bars": 2,
  "nativePatternVersion": 1,
  "expr": {
    "kind": "every",
    "period": 2,
    "offset": 0,
    "transform": { "op": "rev" },
    "body": {
      "kind": "seq",
      "items": [
        { "kind": "atom", "ch": "lead", "note": "c4" },
        { "kind": "seq", "items": [
          { "kind": "atom", "ch": "lead", "note": "e4" },
          { "kind": "atom", "ch": "lead", "note": "g4" }
        ] },
        { "kind": "rest" },
        { "kind": "atom", "ch": "lead", "note": "a4" }
      ]
    }
  }
}
```

Output (identical to vendored Strudel `strudel.note('c4 [e4 g4] ~ a4').every(2, (x) => x.rev())` once sorted ascending by `beat`):
- Cycle 0 (reversed): `(0, 1, 69)`, `(2, 0.5, 67)`, `(2.5, 0.5, 64)`, `(3, 1, 60)`
- Cycle 1 (original): `(4, 1, 60)`, `(5, 0.5, 64)`, `(5.5, 0.5, 67)`, `(7, 1, 69)`

### 6.4 Layers (`stack`) with explicit tie (`bars: 1`)

```json
{
  "bars": 1,
  "nativePatternVersion": 1,
  "expr": {
    "kind": "stack",
    "items": [
      { "kind": "seq", "items": [
        { "kind": "atom", "ch": "kick" },
        { "kind": "rest" },
        { "kind": "atom", "ch": "kick" },
        { "kind": "rest" }
      ] },
      { "kind": "seq", "items": [
        { "kind": "atom", "ch": "bass", "note": "c2", "vel": 0.8 },
        { "kind": "atom", "ch": "bass", "note": "c2", "vel": 0.8, "tie": true },
        { "kind": "atom", "ch": "bass", "note": "eb2", "vel": 0.7 },
        { "kind": "atom", "ch": "bass", "note": "g2", "vel": 0.75 }
      ] }
    ]
  }
}
```

Output (tie resolves per channel across interleaved `kick`, stable tie-break orders `ch` alphabetically: `bass` before `kick`):
`bass (0, 2, midi=36, vel=0.8)`, `kick (0, 1, midi=null, vel=0.9)`, `bass (2, 1, midi=39, vel=0.7)`, `kick (2, 1, midi=null, vel=0.9)`, `bass (3, 1, midi=43, vel=0.75)`.

### 6.5 Explicit seeds (`bars: 2`, atom seed + `pick` seed)

```json
{
  "bars": 2,
  "nativePatternVersion": 1,
  "expr": {
    "kind": "seq",
    "items": [
      { "kind": "atom", "ch": "hat", "vel": 0.7, "seed": 42 },
      { "kind": "pick", "seed": 1337, "items": [
        { "kind": "atom", "ch": "hat", "vel": 0.5, "seed": 101 },
        { "kind": "rest" },
        { "kind": "atom", "ch": "hat", "vel": 0.9, "seed": 202 }
      ] }
    ]
  }
}
```

With FNV-1a 32-bit `pickIndex(1337, cycle, "c{cycle}/1", 3)`: cycle 0 picks index `2`, cycle 1 picks index `1` (`rest`).
Output: `hat (0, 2, vel=0.7, seed=42)`, `hat (2, 2, vel=0.9, seed=202)`, `hat (4, 2, vel=0.7, seed=42)`.

---

## 7. Unsupported Callbacks & Explicit Legacy Route

The following constructs **cannot** be lowered by `nativePatternVersion: 1` and MUST NOT be silently approximated or dropped:

- Arbitrary JS callbacks (`every(n, (p) => ...)`, `when(fn, fn)`, `jux`, `superimpose`, `layer` with closures, custom `.fmap`/`.withValue`)
- Unseeded or continuous signals (`rand`, `perlin`, `sine.range(...)`)
- Custom objects implementing `queryArc(begin, end)`
- Arbitrary Strudel mini-notation features outside `rest`/`atom`/`seq`/`stack`/`rev`/`every`/`pick` (e.g. euclidean rotation, polymeter, `<...>` alternating syntax until explicitly added in a future `nativePatternVersion`)

**Explicit legacy route:** Author those patterns in PsychoScript using either:

1. **v2 with `fromStrudel`** (`// @hemiola 2`, `proj.pattern(name, { bars }).fromStrudel(ch, strudelPat)`) — materialized inside the Rust PsychoScript guest into standard `patterns.<name>.notes` (`shared/daw.js:498-592`).
2. **Legacy v1 song script** (`title`/`tempo`/`durationSec`/`tracks`) — evaluated via `rust/src/converter.js`.

Rule: if a pattern opts into `nativePatternVersion: 1`, any unsupported construct is a **hard validation error** pointing at the offending JSON path and suggesting the explicit `fromStrudel` legacy route. Never switch engines silently.

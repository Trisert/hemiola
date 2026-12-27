# Issue #34: Busy Render Daemon vs Unresponsive Peer

Focused Bun test verifying that Hemiola distinguishes a live daemon busy executing a large render from a dead socket or a stalled synthetic peer, without replacing live daemons, losing snapshots, or signalling unrelated processes.

## What Changed

- `rust/src/daemon.rs`:
  - Serves `ping` out-of-band via a bounded connection worker pool while keeping `Store` dispatch strictly serialized on the main daemon thread (preserving snapshots, revisions, and DSP single-threadedness).
  - Drops oversized request line buffers (`> 64 KiB`) after parsing, moves `id`/`method`/`params` without cloning `params`, rejects unknown methods before enqueueing, sanitizes/truncates `ActiveOp` method/session fields, and bounds serialized `ping` payloads inside the `64 KiB` probe limit.
  - Updates `queued`, `active`, and `stopping` atomically under `shared`: `daemon.stop` checks `active`/`queued`/`stopping` at enqueue (holding `shared` across non-blocking `try_send`) and re-checks on dequeue; `ping` reports `busy: true` whenever work is active or queued (and not stopping).
  - Adds `DaemonProbe::{NotRunning, Running, Uncertain}` and `probe(sock)` with an absolute `800ms` deadline covering writes and trickle reads, and a `64 KiB` line cap.
  - Updates `ensure_daemon`, `call`, and `stop_daemon` to refuse to replace, interrupt, or signal `Uncertain` peers (and `stop_daemon` refuses to interrupt a `busy` or queued daemon).
  - Applies the same absolute `800ms` deadline and `64 KiB` cap to direct `rpc("ping")` calls.
  - Adds unit tests for stalled peers, trickle peers, oversized `ActiveOp`/`ping` fields, and atomic stop/enqueue races.
- `rust/src/main.rs`:
  - `hem daemon status` performs a single `daemon::probe(&sock)` and exits non-zero with `{"running": null, "status": "uncertain", "error": {"kind": "DaemonUncertain", ...}}` for uncertain peers instead of masking them as `running: false`.
  - `hem daemon stop` relies on `daemon::stop_daemon(&sock)` return value without double-probing.
  - `hem session snapshot save` strictly validates `--label` and rejects unexpected positional/flag arguments instead of silently saving an empty label.
- `tests/issue-34/busy-vs-unresponsive.mjs`:
  - Uses `--label` for `session snapshot save` and verifies positional label rejection.
  - Reference pattern from `tests/daemon-large.mjs` with isolated temp dirs, short Unix sockets (`< 104` bytes), private `HEMIOLA_SAMPLES`, and ownership-verified cleanup.
  - Tests missing socket, dead leftover socket (`ECONNREFUSED`), stalled synthetic peer (accepts connection, never replies), trickle synthetic peer (1 byte every `200ms`), oversized method/session names, unrelated sentinel daemon with snapshot preservation, and a live daemon executing a large synthetic v2 render with two concurrent clients.

## Running

Build `hem` first (outside this check session), then run with Bun against an isolated temporary directory:

```sh
export HEMIOLA_ROOT="$PWD"
export TMPDIR="$(mktemp -d "$HOME/.cache/hem34.XXXXXXXX")"
export HEM_BIN="$PWD/rust/target/release/hem"
bun tests/issue-34/busy-vs-unresponsive.mjs
```

Optional overrides: `LARGE_BARS` (default `176`), `LARGE_BPM` (default `120`), `STOP_TIMEOUT_MS` (default `5000`), `RENDER_TIMEOUT_MS` (default `240000`), `PROBE_TIMEOUT_MS` (default `800`), `CLI_DEADLINE_MS` (default `4000`), `OUT_JSON`, `KEEP_TMP=1`.

Rust unit tests:

```sh
cargo test --manifest-path rust/Cargo.toml --release --locked --lib -- --test-threads=1 daemon::tests
```

## Notes

- `hem daemon status` exits non-zero with `status: "uncertain"` and `running: null` for stalled or trickle peers (single probe, no double-probing). `hem daemon start`, `hem daemon stop`, and `hem session status` also exit non-zero with an `uncertain` error without replacing or signalling the peer.
- During a live render, `hem daemon status` and raw `ping` respond promptly with `running: true`/`pong: true`, `busy: true`, and `activeMethod: "session.render"`.
- A queued `session.snapshot.list` from a second client waits strictly behind the in-flight render and preserves snapshots while `ping` continues answering with `busy: true` and `queuedRequests >= 1`.

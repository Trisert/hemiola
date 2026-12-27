# Issue #34: Busy Render Daemon vs Unresponsive Peer

Focused Bun test verifying that Hemiola distinguishes a live daemon busy executing a large render from a dead socket or a stalled synthetic peer, without replacing live daemons, losing snapshots, or signalling unrelated processes.

## What Changed

- `rust/src/daemon.rs`:
  - Serves `ping` out-of-band via a bounded connection worker pool while keeping `Store` dispatch strictly serialized on the main daemon thread (preserving snapshots, revisions, and DSP single-threadedness).
  - Adds `busy`, `queuedRequests`, and (when active) `activeMethod`, `activeSession`, `activeStartedAt`, and `activeElapsedMs` to `ping` responses.
  - Adds `DaemonProbe::{NotRunning, Running, Uncertain}` and `probe(sock)` with a bounded `800ms` timeout and `64 KiB` line cap.
  - Updates `ensure_daemon`, `call`, and `stop_daemon` to refuse to replace, interrupt, or signal `Uncertain` peers (and `stop_daemon` refuses to interrupt a `busy` daemon).
  - Bounds direct `rpc("ping")` timeout to `800ms`.
  - Adds unit test `probe_distinguishes_dead_socket_and_stalled_peer` and asserts idle `ping` fields in `daemon_roundtrip_and_stop`.
- `tests/issue-34/busy-vs-unresponsive.mjs`:
  - Reference pattern from `tests/daemon-large.mjs` with isolated temp dirs, short Unix sockets (`< 104` bytes), private `HEMIOLA_SAMPLES`, and ownership-verified cleanup.
  - Tests missing socket, dead leftover socket (`ECONNREFUSED`), stalled synthetic peer (accepts connection, never replies), unrelated sentinel daemon with snapshot preservation, and a live daemon executing a large synthetic v2 render with two concurrent clients.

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

- `rust/src/main.rs` is outside this task's ownership, so `hem daemon status` still prints `{"running": false, "socket": "..."}` when `daemon::is_running` returns `false` on a stalled peer; it completes within the bounded probe deadline, while `hem daemon start`, `hem daemon stop`, and `hem session status` exit non-zero with an `uncertain` error without replacing or signalling the peer.
- During a live render, `hem daemon status` and raw `ping` respond promptly with `running: true`/`pong: true`, `busy: true`, and `activeMethod: "session.render"`.
- A queued `session.snapshot.list` from a second client waits strictly behind the in-flight render and preserves snapshots while `ping` continues answering with `busy: true` and `queuedRequests >= 1`.

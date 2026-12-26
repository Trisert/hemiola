# Issue #26: Concurrent MCP Revision Conflict Test

This standalone Node.js (`.mjs`) test verifies optimistic concurrency across two independent `hem mcp` stdio clients sharing the same private daemon socket and synthetic v2 PsychoScript session.

## What It Tests

1. **Shared daemon & base revision**: Both MCP clients initialize against the same private Unix socket, verify `engine_info.compatible === true` and matching daemon PID, validate a synthetic v2 fixture (`song_validate` with `strict: true`), save baseline snapshot `s1` (`base`), and observe the same `rev` and `sourceHash` via `song_inspect`.
2. **Concurrent `song_patch` race**: Client A and Client B submit distinct multi-edit `song_patch` calls against the same `rev` and `sourceHash`. Exactly one succeeds (`rev + 1`) and exactly one fails with a conflict error (`isError: true`). The script asserts zero partial mutation (neither edit from the losing patch appears).
3. **Selective inspection & retry**: The losing client calls `song_inspect` (`summary`, `channels`, `events`, and `source` with `find`) to pick up the new `rev` and `sourceHash`, then retries its `song_patch`. Both edits coexist cleanly and snapshot `s2` (`after-both`) is saved.
4. **Concurrent `song_script` race & retry**: Both clients race full `song_script` replacements against the same `rev`/`sourceHash`. Exactly one wins with zero leakage from the loser. The loser re-inspects, retries on top of the winner's revision, and snapshot `s3` (`after-script-merge`) is saved.
5. **Snapshot restore guard & history integrity**: A stale `song_snapshot_restore` is rejected without mutating the session. A concurrent `song_snapshot_restore` race yields exactly one winner. Both clients see identical immutable snapshot metadata (`s1`, `s2`, `s3`), and guarded restores of `s1` and `s2` reproduce the exact expected `sourceHash` values.

## Running

Use an isolated temporary directory under `~/.cache` (short path for Unix socket limits), a private sample root, and optionally `HEM_BIN` to point at an existing read-only `hem` binary without building:

```sh
export HEMIOLA_ROOT="$PWD"
export TMPDIR="$(mktemp -d "$HOME/.cache/hem26.XXXXXXXX")"
export HEM_BIN=/home/hermes/hemiola/rust/target/release/hem
~/.local/bin/node tests/issue-26/concurrent-mcp.mjs
```

The script creates its own subdirectory, `d.sock`, and `samples/` inside `TMPDIR`, stops only the daemon it started, and removes its temporary directory on exit. Remove the outer `TMPDIR` afterwards if desired:

```sh
rmdir "$TMPDIR"
```

## Limitations

- The fixture is synthetic (`// @hemiola 2`) and tests state/concurrency semantics without rendering WAV audio.
- Hemiola's daemon serializes RPC dispatch over a single Unix socket; this test exercises two concurrent MCP stdio clients racing into that serialized server rather than multi-daemon distributed writes.
- In `song_script` retry, the test re-reads `song_source` after selective inspection to produce a full replacement script, since `song_script` requires the complete script source.

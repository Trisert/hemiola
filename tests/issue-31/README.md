# Issue #31: Managed update and rollback harness

Standalone Bun test verifying `hem update --local`, `hem update --rollback`, verification-failure isolation, and session/snapshot preservation across **two** Unix daemon sockets only, without modifying any real installation.

## Run

Build `hem` first (or pass an existing binary via `HEM_BIN`), then run with Bun:

```sh
export HEMIOLA_ROOT="$PWD"
export HEM_BIN="$PWD/rust/target/release/hem"
export TMPDIR="$(mktemp -d "$HOME/.cache/hem31.XXXXXXXX")"
bun tests/issue-31/managed-update-rollback.mjs
rm -rf "$TMPDIR"
```

## Covered checks

- **Isolation:** Overrides `HOME` to a disposable temporary directory so `.local/bin/hem`, `.local/share/hemiola/{builds,updater-state.json,updater.log,update.lock}`, and `.cargo/bin/cargo` stay inside the temp root. Uses only two daemon sockets (`a.sock` and `b.sock`) and asserts no extra `.sock` files appear under the temp root.
- **Safety guards (pre-switch, no network):** Rejects unmanaged symlink targets, non-`main` branches, dirty working trees, non-official `origin` URLs, and MCP `engine_update` without `confirm: true`.
- **Simulated verification failures:** Stubs `cargo` at `$HOME/.cargo/bin/cargo` (no real builds) to fail at `cargo build`, `cargo test`, `hem doctor`, `hem check`, and MCP `engine_info` (`compatible: false`). After each failure, asserts the symlink, `updater-state.json`, daemon A PID, session revision/hash/source, snapshot list, and `hem version` are unchanged.
- **Staged switch & daemon isolation:** Runs a passing `--local` update, checks `updater-state.json` and `updater.log` (`old daemon retained`), confirms a repeated `--local` call is an up-to-date no-op, starts daemon B on `b.sock`, and checks session/snapshot isolation between `a.sock` and `b.sock`.
- **Rollback & missing target safety:** Runs `hem update --rollback`, confirms both daemons remain alive, verifies the restored symlink works against `a.sock` (including restoring the pre-update snapshot), and verifies rollback fails cleanly when the recorded target file is missing.

## Scope notes

- Never invokes `git fetch` or real `cargo` builds; `validate_repo` non-local fetch/fast-forward is outside this offline harness.
- The stubbed candidate `mcp` handshake responds directly without spawning a daemon so no third Unix socket is created during verification.
- Stops only the daemons started on `a.sock` and `b.sock` and removes the temporary directory in `finally`.

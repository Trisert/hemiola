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

- **Isolation:** Overrides `HOME` to a short fresh `0700` temporary root (rejecting unsafe paths and falling back to `/tmp` when `TMPDIR` exceeds the `update.rs` socket-path budget) so `.local/bin/hem`, `.local/share/hemiola/{builds,sockets,updater-state.json,updater.log,update.lock}`, and `.cargo/bin/cargo` stay inside the temp root. Uses only two daemon sockets (`a.sock` and the updater-generated socket under `.local/share/hemiola/sockets/`), asserts no extra `.sock` files appear under the temp root, and checks `/tmp/hm-<uid>` for fallback leaks against a pre-run baseline.
- **Safety guards (pre-switch, no network):** Rejects unmanaged symlink targets, non-`main` branches, dirty working trees, non-official `origin` URLs, and MCP `engine_update` without `confirm: true`.
- **Simulated verification failures:** Stubs `cargo` at `$HOME/.cargo/bin/cargo` (no real builds) to fail at `cargo build`, `cargo test`, `hem doctor`, `hem check`, and MCP `engine_info` (`compatible: false`). After each failure, asserts the symlink, `updater-state.json`, daemon A PID, session revision/hash/source, snapshot list, and `hem version` are unchanged.
- **Staged switch & daemon isolation:** Runs a passing `--local` update, asserts `oldSha`/`newSha`/`version` match repo `HEAD` (as `update.rs` emits on `--local`) while `previous` points at the `oldSha` launcher, parses and validates the generated launcher's exported `SB_DAEMON_SOCK`/`HEMIOLA_ROOT`/`exec` target (with the stub preserving incoming env vars), checks `updater-state.json` and `updater.log` (`old daemon retained`), confirms a repeated `--local` call is an up-to-date no-op, starts daemon B with `SB_DAEMON_SOCK=a.sock` in the caller env to prove the launcher switches to its own socket, and checks session/snapshot isolation between both daemons.
- **Rollback & missing target safety:** Runs `hem update --rollback`, confirms both daemons remain alive, verifies the restored symlink works against `a.sock` (including restoring the pre-update snapshot), and verifies rollback fails cleanly when the recorded target file is missing.

## Scope notes

- Never invokes `git fetch` or real `cargo` builds; `validate_repo` non-local fetch/fast-forward is outside this offline harness.
- The disposable git repo includes `engine/package.lock` pinned to `refs/tags/v0.0.30` so `rust/src/update.rs` resolves the Blood toolchain version, and session scripts use ProjectIR v2 (`// @hemiola 2`) syntax.
- The stubbed candidate `mcp` handshake responds directly without spawning a daemon so no third Unix socket is created during verification.
- Marks daemons as started before spawning so `finally` stops them even on post-spawn errors, checks `/tmp/hm-<uid>` for new entries without deleting pre-existing files, and removes only the temporary run root.

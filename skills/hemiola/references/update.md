# Updating Hemiola

Treat “Aggiorna Hemiola” as a request to update the existing installation and verify it. Use the existing distribution channel. Never publish commits, install a prerelease, switch branches, reset, stash or terminate an existing daemon as part of an update.

## Agent procedure

1. Locate `hem` with `command -v hem` (also check `~/.local/bin/hem`), resolve the symlink and identify the original source checkout. Check `~/hemiola` or `~/.local/share/hemiola/updater-state.json` for `repo`. Use the original clone, never a staged `builds/` directory. Record `engine_info`, `session_list`, current MCP command and socket. If the tool is missing, record that the old host predates the handshake. Export active `song_source` results to new private files before switching. Never overwrite saved songs. Snapshot history lives in daemon memory; keep the old socket available.
2. In an official Git install, run `hem update --check` then `hem update`. The native Rust updater requires Git, Rust 1.99.1, Blood 0.0.30, Clang and an existing `~/.local/bin/hem` symlink. It fetches `origin/main`, requires clean, non-divergent `main`, stages a locked build and tests, runs doctor, strict validation and an isolated MCP handshake, fast-forwards the checkout, then switches the symlink. If checks fail, report the exact blocker. Never use `--local` to bypass a discrepancy; it is for explicit maintainer testing of committed HEAD only.
3. Use the **absolute launcher path** returned by the updater for the MCP command, followed by `mcp`. Change only Hemiola's entry. Remove an obsolete per-server `SB_DAEMON_SOCK` setting; the launcher selects its own socket. Preserve other environment settings. If using OpenCode, update `mcp.servers.hemiola` in the active config; changing the command to the specific versioned launcher triggers reconnection. Refresh the installed `skills/hemiola` directory from the build, backing up the previous skill outside skill discovery. Preserve custom edits. Keep user projects in the original workspace, outside managed builds.
4. Verify the connected **client** with `engine_info` (`compatible:true`, matching DSP and daemon PID from the updater), `instrument_list`, and `session_list`. Restore exported source into missing session names with `song_script` and check `sourceHash`. Never replace an existing session without checking its revision and hash. Migrated sessions have new revisions; old snapshots remain on the old daemon. Report the old/new commit, active DSP, tests, session status and rollback command. If the client cannot reload, distinguish the staged server from the active client.

### Native commands and MCP

- `hem version` reports the running host, DSP and capabilities. `hem update --check` returns the installed and target commits. `hem update` builds only when needed. The Git updater never publishes changes.
- MCP: use `engine_update_check {}`, then only on explicit request `engine_update {"action":"apply","confirm":true}` (or `"rollback"`). For a long build prefer the CLI if the MCP client has a short timeout. Never reissue a timed-out update blindly; inspect the installation first.
- Older builds without these commands need a one-time bootstrap: build the current source checkout with `cargo build --release --locked` in `rust/`, and run the resulting `target/release/hem update`. Use the same binary to switch forward after rollback to an older host that lacks the updater.

### Common blockers and automatic recovery

- **Pinned Blood version mismatch** (e.g. `Hemiola requires pinned Blood 0.0.30, found: blood 0.0.25`): check `~/.blood/toolchains/v0.0.30`. The managed toolchain directory is derived from `engine/package.lock` (`~/.blood/toolchains/v<versione>`, oggi `v0.0.30`). If present, rerun with `PATH="$HOME/.blood/toolchains/v0.0.30:$PATH" hem update` without editing `rust/build.rs` or `engine/package.lock`.
- **Dirty checkout or divergent `main`**: stop and report `git status -sb` + `git log -1 --oneline`; never auto-reset, stash or force-pull.
- **Timed-out MCP/CLI update**: inspect `~/.local/share/hemiola/updater-state.json` and `~/.local/share/hemiola/updater.log` (and check running processes) before retrying.
- **Stale daemon after switching**: verify with `hem daemon status` and `hem doctor`. The managed launcher selects its own socket; if an older daemon holds sessions you still need, export `song_source` first before switching/restarting. Never use global process kills.
- **Pre-v0.2.0 skill/docs**: refresh the installed `skills/hemiola` folder from the updated build so subsequent sessions see only the headless native engine (`ProjectIR` + `nativePatternVersion: 1`).

## Rollback

Run `hem update --rollback` in the original clone. This swaps the executable link with the recorded previous target, leaving Git history, songs, and running daemons intact. Point MCP at the restored launcher, or restore the original binary command **and socket** for a pre-updater installation. Restore the matching skill backup and verify again. History and logs: `~/.local/share/hemiola/{updater-state.json,updater.log}`. Builds are retained for recovery; do not remove a build used by a running daemon.

## Release installations

For tarballs, compare the installed tag to the latest stable release from `https://github.com/Trisert/hemiola/releases/latest`. Use the matching Linux x86_64, Linux arm64 or macOS arm64 archive and its `.sha256` from that release. Check the digest before extraction (`sha256sum` or `shasum -a 256`), extract to a fresh versioned directory, run the bundled `hem doctor`, and start MCP on a fresh socket. Verify before replacing a managed symlink or changing the client. Keep the previous path and socket for rollback. Never replace a newer source build with an older release. If version, provenance, asset or checksum cannot be established, stop and report why. The native updater is for Git installs only.

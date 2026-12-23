# daemon + MCP (Baku-style layer)

Warm Node daemon holding sessions, compiled songs, PCM render cache, and snapshots over a local Unix socket (NDJSON RPC). The CLI auto-starts it on first session call. The native Rust host (`rust/src/daemon.rs`) implements the same protocol, CLI commands and JSON shapes with the same `hem` binary name; see `rust/README.md`.

- Socket: `$SB_DAEMON_SOCK` or `$TMPDIR/hemiola-<uid>.sock` (chmod 0600)
- Files beside socket: `.pid`, `.log`
- Engine wasm is loaded once per daemon; default session is warmed with the demo song.

## Semantics

- `session.script`: compiles the PsychoScript source **before** committing. A failed compile returns `{ok:false, error:{kind,message,location,rolledBack:true,stateUnchanged:true}}` and leaves the session untouched.
- `session.render`: renders current song through Blood wasm at 48 kHz, writes WAV to the requested path, caches PCM per revision (`cached:true` on repeat).
- `session.snapshot.save/list/restore`: snapshot stores source + compiled song; restore reverts both and bumps `rev`.
- `rev` increments on every applied script/restore; `sourceHash` is a short sha256.

## CLI

```sh
hem daemon start|stop|status
hem session status|list|source|reset|script <file|->|events [--format json]
sb session render <out.wav>
sb session snapshot save [--label L] | list | restore <id|label>
hem mcp
```

## MCP stdio tools

`hem mcp` (or `rust/target/release/hem mcp` for the native host) speaks newline-delimited JSON-RPC 2.0 (MCP `initialize`, `tools/list`, `tools/call`). Tools:

`hemiola_guide`, `session_list`, `song_status`, `song_source`, `song_reset`, `song_script`, `song_events`, `song_render`, `song_snapshot_save`, `song_snapshot_list`, `song_snapshot_restore`. `hemiola_guide {topic?}` returns the same in-tool guide as `hem guide` without needing the daemon.

Example OpenCode MCP entry (adjust path; native host alternative: `["/abs/hemiola/rust/target/release/hem", "mcp"]`):

```json
{ "mcp": { "hemiola": { "type": "local", "command": ["node", "/home/nicola/proj/strudel-blood/bin/hem.mjs", "mcp"] } } }
```

Tool errors return `isError: true` with JSON text including `kind`, `message`, `location`, `rolledBack`.

## Tests

`node tests/daemon-mcp.mjs` runs the full flow on an isolated socket: auto-start, warm session, script apply, failed-script rollback, snapshot restore, cached render, analyze, MCP initialize/tools/list/tools/call (valid + error), daemon stop.

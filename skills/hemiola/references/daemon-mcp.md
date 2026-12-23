# Daemon, sessions, snapshots and MCP

## Warm daemon

Socket: `$SB_DAEMON_SOCK` or `$TMPDIR/hemiola-<uid>.sock` (0600). Auto-starts on first session/MCP call. The native Rust daemon (`rust/src/daemon.rs`, default) and the Node daemon (`daemon/`) are protocol-compatible and expose the same CLI and JSON shapes under the same `hem` binary name (only one `hem` on PATH at a time).

```sh
hem daemon start | status | stop
hem session status [--name default]
hem session source [--name default]
hem session reset [--name default]
hem session script songs/track.js [--name default]   # or - for stdin
hem session events [--format summary|json] [--name default]
hem session render out/take.wav [--name default]
hem session snapshot save [--label take1] [--name default]
hem session snapshot list [--name default]
hem session snapshot restore take1 [--name default]
hem session list
```

- `session script` compiles before committing. A failure returns
  `{ok:false, error:{kind,message,location,rolledBack:true,stateUnchanged:true}}`
  and leaves the session untouched.
- `session render` caches PCM per revision (`cached:true` on recompute-free repeats).
- Snapshot restore reverts source + compiled song and increments `rev`.
- Failed script error: `{kind:'ParseError'|'ExecutionFailure', message, location:{line,column}|null, rolledBack:true, stateUnchanged:true}`; lines refer to your song script.
- `sourceHash` is `sha256(source)[:12]`.

## MCP tools (`hem mcp`, stdio JSON-RPC; Node and native Rust hosts)

| Tool | Args | Result |
|---|---|---|
| `hemiola_guide` | `{topic?}` | in-tool guide text |
| `session_list` | `{}` | warm sessions |
| `song_status` | `{name?}` | title, tempo, events, rev, snapshots |
| `song_source` | `{name?}` | current PsychoScript source |
| `song_reset` | `{name?}` | reset to demo song |
| `song_script` | `{source, name?}` | apply new script; error => `isError:true` + rolledBack |
| `song_events` | `{name?, format?}` | summary or full Song JSON |
| `song_render` | `{out, name?}` | render WAV (48 kHz) + stats JSON |
| `song_snapshot_save` | `{label?, name?}` | saved snapshot id |
| `song_snapshot_list` | `{name?}` | snapshot list |
| `song_snapshot_restore` | `{id, name?}` | restored status |

OpenCode config under `mcp.servers`:

```json
"hemiola": { "type": "local", "command": ["hem", "mcp"], "cwd": "~", "pool": true }
```

If `hem` is not on PATH: use `["node", "/abs/path/to/hemiola/bin/hem.mjs", "mcp"]` (Node host) or `["/abs/path/to/hemiola/rust/target/release/hem", "mcp"]` (native Rust host, no Node runtime).

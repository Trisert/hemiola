//! Minimal stdio MCP server (newline-delimited JSON-RPC 2.0) proxying tools to the daemon.
use crate::agent;
use crate::daemon;
use crate::guide;
use serde_json::{json, Map, Value};
use std::io::{self, BufRead, Write};
use std::path::Path;

type EnsureFn = fn(&Path, &Path) -> Result<bool, String>;
type RpcFn = fn(&Path, &str, Value) -> Result<Value, String>;
type GuideFn = fn(Option<&str>) -> String;

#[derive(Clone, Copy)]
struct Deps {
    ensure: EnsureFn,
    rpc: RpcFn,
    guide: GuideFn,
}

impl Deps {
    fn real() -> Self {
        Self {
            ensure: daemon::ensure_daemon,
            rpc: daemon::rpc,
            guide: guide::guide_for,
        }
    }
}

/// Run the MCP server on stdin/stdout, using the daemon at `sock`.
pub fn serve_mcp(sock: &Path, demo_path: &Path) -> Result<(), String> {
    let stdin = io::stdin();
    let mut stdout = io::stdout().lock();
    let reader = stdin.lock();
    serve_io(reader, &mut stdout, sock, demo_path, Deps::real())
}

fn serve_io<R: BufRead, W: Write>(
    reader: R,
    writer: &mut W,
    sock: &Path,
    demo_path: &Path,
    deps: Deps,
) -> Result<(), String> {
    let mut reader = reader;
    loop {
        let mut line = String::new();
        let n = std::io::Read::take(&mut reader, 7*1024*1024).read_line(&mut line).map_err(|e|format!("failed to read stdin: {e}"))?;
        if n==0 {break;}
        if n>=7*1024*1024 {return Err("MCP request exceeds limit".into());}
        if line.trim().is_empty() {
            continue;
        }
        let Some(resp) = handle_line_with(&line, sock, demo_path, deps) else {
            continue;
        };
        let encoded = serde_json::to_string(&resp)
            .map_err(|e| format!("failed to encode response: {e}"))?;
        writer
            .write_all(encoded.as_bytes())
            .map_err(|e| format!("failed to write stdout: {e}"))?;
        writer
            .write_all(b"\n")
            .map_err(|e| format!("failed to write stdout: {e}"))?;
        writer
            .flush()
            .map_err(|e| format!("failed to flush stdout: {e}"))?;
    }
    Ok(())
}

fn handle_line_with(line: &str, sock: &Path, demo_path: &Path, deps: Deps) -> Option<Value> {
    let msg: Value = serde_json::from_str(line).ok()?;
    if !msg.is_object() {
        return None;
    }
    handle_message(&msg, sock, demo_path, deps)
}

fn handle_message(msg: &Value, sock: &Path, demo_path: &Path, deps: Deps) -> Option<Value> {
    // Any message without an id is a notification (or malformed) and gets no response.
    let id = msg.get("id")?.clone();
    let method = msg.get("method").and_then(Value::as_str);
    let params = msg.get("params").cloned().unwrap_or_else(|| json!({}));
    match method {
        Some("initialize") => {
            // The daemon may not be up yet; record failures and continue.
            let _ = (deps.ensure)(sock, demo_path);
            let protocol_version = params
                .get("protocolVersion")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or("2024-11-05");
            Some(json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "protocolVersion": protocol_version,
                    "capabilities": { "tools": {} },
                    "serverInfo": { "name": "hemiola", "version": "0.1.0" }
                }
            }))
        }
        Some("notifications/initialized") | Some("notifications/cancelled") => None,
        Some("ping") => Some(json!({ "jsonrpc": "2.0", "id": id, "result": {} })),
        Some("tools/list") => Some(json!({
            "jsonrpc": "2.0",
            "id": id,
            "result": { "tools": tools() }
        })),
        Some("tools/call") => Some(handle_tools_call(id, &params, sock, demo_path, deps)),
        Some(other) => Some(json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": -32601, "message": format!("Method not found: {other}") }
        })),
        None => Some(json!({
            "jsonrpc": "2.0",
            "id": id,
            "error": { "code": -32601, "message": "Method not found: " }
        })),
    }
}

fn handle_tools_call(id: Value, params: &Value, sock: &Path, demo_path: &Path, deps: Deps) -> Value {
    let name = params.get("name").and_then(Value::as_str);
    let args = params.get("arguments").cloned().unwrap_or_else(|| json!({}));
    let outcome = match name {
        Some(name) => call_tool(name, &args, sock, demo_path, deps),
        None => Err("unknown tool: undefined".to_string()),
    };
    match outcome {
        Ok(value) => {
            let text = serde_json::to_string_pretty(&value)
                .unwrap_or_else(|_| "null".to_string());
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": { "content": [{ "type": "text", "text": text }] }
            })
        }
        Err(err) => {
            let info = error_info(&err);
            let text = serde_json::to_string_pretty(&info)
                .unwrap_or_else(|_| "{}".to_string());
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "content": [{ "type": "text", "text": text }],
                    "isError": true
                }
            })
        }
    }
}

fn error_info(err: &str) -> Value {
    match serde_json::from_str::<Value>(err) {
        Ok(v @ Value::Object(_)) => v,
        _ => json!({ "error": err }),
    }
}

fn guide_result(args: &Value, deps: Deps) -> Value {
    let raw = args
        .get("topic")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty());
    let topic = raw.unwrap_or("overview");
    let guide_text = (deps.guide)(raw);
    json!({ "topic": topic, "guide": guide_text })
}

fn attach_daemon_status(value: &mut Value, sock: &Path, deps: Deps) {
    let (daemon, compatible) = match (deps.rpc)(sock, "ping", json!({})) {
        Ok(ping) => {
            let ok = agent::compatible(&ping);
            (ping, ok)
        }
        Err(err) => (
            json!({
                "online": false,
                "error": err,
                "note": "Daemon is offline or unreachable; local engine_info is still available. Start or reconnect a compatible daemon before calling session or render tools."
            }),
            false,
        ),
    };
    match value {
        Value::Object(map) => {
            map.insert("daemon".to_string(), daemon);
            map.insert("compatible".to_string(), Value::Bool(compatible));
        }
        other => {
            let local = other.take();
            *other = json!({
                "local": local,
                "daemon": daemon,
                "compatible": compatible
            });
        }
    }
}

fn ensure_compatible_daemon_for_render(
    sock: &Path,
    demo_path: &Path,
    deps: Deps,
) -> Result<(), String> {
    if let Err(err) = (deps.ensure)(sock, demo_path) {
        return Err(json!({
            "kind": "daemon_offline",
            "error": format!("refusing session.render: daemon startup failed: {err}"),
            "sessionsPreserved": true,
            "action": "Fix the daemon startup error, verify engine_info reports compatible=true, and retry song_render. Existing sessions were not modified."
        })
        .to_string());
    }
    let ping = match (deps.rpc)(sock, "ping", json!({})) {
        Ok(ping) => ping,
        Err(err) => {
            return Err(json!({
                "kind": "daemon_offline",
                "error": format!("refusing session.render: daemon ping failed: {err}"),
                "sessionsPreserved": true,
                "action": "Ensure the daemon is running and reachable, verify engine_info reports compatible=true, and retry song_render. Existing sessions were not modified."
            })
            .to_string());
        }
    };
    if !agent::compatible(&ping) {
        return Err(json!({
            "kind": "daemon_mismatch",
            "error": "refusing session.render: running daemon is incompatible with this hemiola binary",
            "daemon": ping,
            "compatible": false,
            "sessionsPreserved": true,
            "action": "Save/note your session state, restart the daemon with this hemiola binary, verify engine_info reports compatible=true, and retry song_render. Existing sessions were not modified."
        })
        .to_string());
    }
    Ok(())
}

fn call_tool(name: &str, args: &Value, sock: &Path, demo_path: &Path, deps: Deps) -> Result<Value, String> {
    if name == "hemiola_guide" {
        return Ok(guide_result(args, deps));
    }
    if let Some(local_result) = agent::local(name, args) {
        let mut value = local_result?;
        if name == "engine_info" {
            attach_daemon_status(&mut value, sock, deps);
        }
        return Ok(value);
    }

    let args_obj = args.as_object();
    let get = |key: &str| -> Option<&Value> {
        args_obj
            .and_then(|a| a.get(key))
            .filter(|v| !v.is_null())
    };
    let required = |key: &str| -> Result<Value, String> {
        get(key)
            .cloned()
            .ok_or_else(|| format!("missing required argument: {key}"))
    };

    let mut params = Map::new();
    if name != "session_list" {
        if let Some(n) = get("name") {
            params.insert("name".to_string(), n.clone());
        }
    }

    let method = match name {
        "session_list" => "session.list",
        "song_inspect" | "song_patch" => {
            for k in ["view","channel","bar","bars","offset","limit","find","rev","sourceHash","edits"] {if let Some(x)=get(k){params.insert(k.to_owned(),x.clone());}}
            if name=="song_patch" {"session.patch"} else {"session.inspect"}
        }
        "song_status" => "session.status",
        "song_source" => "session.source",
        "song_reset" => "session.reset",
        "song_script" => {
            let source = required("source")?;
            params.insert("source".to_string(), source);
            for key in ["rev", "sourceHash"] {
                if let Some(value) = get(key) { params.insert(key.to_string(), value.clone()); }
            }
            "session.script"
        }
        "song_events" => {
            let format = get("format")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .unwrap_or("summary");
            params.insert("format".to_string(), Value::String(format.to_string()));
            "session.events"
        }
        "song_render" => {
            let out = required("out")?;
            params.insert("out".to_string(), out);
            if let Some(stem) = get("stem") { params.insert("stem".to_string(), stem.clone()); }
            "session.render"
        }
        "song_snapshot_save" => {
            let label = get("label").and_then(Value::as_str).unwrap_or("");
            params.insert("label".to_string(), Value::String(label.to_string()));
            "session.snapshot.save"
        }
        "song_snapshot_list" => "session.snapshot.list",
        "song_snapshot_restore" => {
            let id = required("id")?;
            params.insert("id".to_string(), id);
            for key in ["rev", "sourceHash"] {
                if let Some(value) = get(key) { params.insert(key.to_string(), value.clone()); }
            }
            "session.snapshot.restore"
        }
        _ => return Err(format!("unknown tool: {name}")),
    };

    if method == "session.render" {
        ensure_compatible_daemon_for_render(sock, demo_path, deps)?;
    } else {
        (deps.ensure)(sock, demo_path)?;
    }
    (deps.rpc)(sock, method, Value::Object(params))
}

fn tools() -> Value {
    json!([
        {
            "name": "session_list",
            "description": "List warm Strudel-Blood sessions.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "hemiola_guide",
            "description": "Read Hemiola guide topics before writing songs or using tools: start, scripting, mini, patterns, cli, daemon, mcp, troubleshooting, examples. Call with no topic for the topic list.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "topic": { "type": "string", "description": "guide topic (default: overview)" }
                },
                "additionalProperties": false
            }
        },
        {
            "name": "engine_info",
            "description": "Inspect local engine capabilities and metadata (including additive phasePreserving .s16le STFT format, gain/floor/cutoff limits, source requirement, and HSP1 distinction), plus daemon ping status and compatibility.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "engine_update_check",
            "description": "Check the managed source installation against the official main branch.",
            "inputSchema": {"type":"object","properties":{},"additionalProperties":false}
        },
        {
            "name": "engine_update",
            "description": "Only on explicit user request: build and apply a native update, or switch to the previous launcher. Reconnect MCP using the returned launcher.",
            "inputSchema": {"type":"object","properties":{"action":{"type":"string","enum":["apply","rollback"]},"confirm":{"type":"boolean","const":true}},"required":["action","confirm"],"additionalProperties":false}
        },
        {
            "name":"soundfont_list","description":"List banks and programs in a trusted SF2 under sampleRoot.","inputSchema":{"type":"object","properties":{"file":{"type":"string"}},"required":["file"],"additionalProperties":false}
        },
        {
            "name": "instrument_list",
            "description": "List available instruments supported by the engine.",
            "inputSchema": { "type": "object", "properties": {}, "additionalProperties": false }
        },
        {
            "name": "instrument_describe",
            "description": "Describe a single instrument and its parameters/controls.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "instrument name" }
                },
                "required": ["name"],
                "additionalProperties": false
            }
        },
        {
            "name": "song_analyze",
            "description": "Analyze a mono or stereo PCM16 WAV file at the given path.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "path": { "type": "string", "description": "path to PCM16 WAV file" }
                },
                "required": ["path"],
                "additionalProperties": false
            }
        },
        {
            "name": "song_validate",
            "description": "Validate a PsychoScript + Strudel song source without mutating any session.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "source": { "type": "string", "description": "PsychoScript song source text" },
                    "strict": { "type": "boolean", "description": "Optional strict validation mode" }
                },
                "required": ["source"],
                "additionalProperties": false
            }
        },
        {
            "name": "song_status",
            "description": "Show the current compiled song/session status (title, tempo, events, rev, snapshots).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string", "description": "session name (default: default)" }
                },
                "additionalProperties": false
            }
        },
        {
            "name": "song_source",
            "description": "Return the current PsychoScript source of a session.",
            "inputSchema": {
                "type": "object",
                "properties": { "name": { "type": "string" } },
                "additionalProperties": false
            }
        },
        {
            "name": "song_reset",
            "description": "Reset a session to the bundled demo song.",
            "inputSchema": {
                "type": "object",
                "properties": { "name": { "type": "string" } },
                "additionalProperties": false
            }
        },
        {
            "name": "song_script",
            "description": "Compile and run a PsychoScript + Strudel song script (must define title, tempo, durationSec, tracks). Failed compiles roll back: session state is unchanged and an error is returned.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "source": { "type": "string", "description": "PsychoScript song source text" }
                    ,"rev": { "type": "integer", "minimum": 0, "description": "Optional optimistic concurrency revision" }
                    ,"sourceHash": { "type": "string", "description": "Optional expected current sourceHash" }
                },
                "required": ["source"],
                "additionalProperties": false
            }
        },
        {
            "name":"song_inspect",
            "description":"Compact session summary, v2 channels, event onsets (zero-based 4-beat bars), or numbered source lines starting at the first literal find. Offset counts matching items.",
            "inputSchema":{"type":"object","additionalProperties":false,"properties":{
                "name":{"type":"string"},"view":{"type":"string","enum":["summary","channels","events","source"]},
                "channel":{"type":"string"},"bar":{"type":"integer","minimum":0},"bars":{"type":"integer","minimum":1},
                "find":{"type":"string"},"offset":{"type":"integer","minimum":0},"limit":{"type":"integer","minimum":1,"maximum":64}
            }}
        },
        {
            "name":"song_patch",
            "description":"Atomically replace unique nonoverlapping literal passages in the original source. Requires current rev from song_inspect. Strict validation before commit.",
            "inputSchema":{"type":"object","additionalProperties":false,"required":["rev","edits"],"properties":{
                "name":{"type":"string"},"rev":{"type":"integer","minimum":0},"sourceHash":{"type":"string"},
                "edits":{"type":"array","minItems":1,"maxItems":16,"items":{"type":"object","additionalProperties":false,
                    "required":["find","replace"],"properties":{"find":{"type":"string","minLength":1},"replace":{"type":"string"}}}}
            }}
        },
        {
            "name": "song_events",
            "description": "Get compiled events of a session (summary or full JSON song).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "format": { "type": "string", "enum": ["summary", "json"] }
                },
                "additionalProperties": false
            }
        },
        {
            "name": "song_render",
            "description": "Render the current session song through the Blood pkg/audio engine (48 kHz) to a WAV file and return stats.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "out": { "type": "string", "description": "output WAV path" }
                    ,"stem": { "type": "integer", "description": "Optional v2 channel index; -1 renders master" }
                },
                "required": ["out"],
                "additionalProperties": false
            }
        },
        {
            "name": "song_snapshot_save",
            "description": "Save a snapshot (source + compiled song) of the current session.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "label": { "type": "string" }
                },
                "additionalProperties": false
            }
        },
        {
            "name": "song_snapshot_list",
            "description": "List snapshots of a session.",
            "inputSchema": {
                "type": "object",
                "properties": { "name": { "type": "string" } },
                "additionalProperties": false
            }
        },
        {
            "name": "song_snapshot_restore",
            "description": "Restore a snapshot by id or label.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "name": { "type": "string" },
                    "id": { "type": "string" }
                    ,"rev": { "type": "integer", "minimum": 0 }
                    ,"sourceHash": { "type": "string" }
                },
                "required": ["id"],
                "additionalProperties": false
            }
        }
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    thread_local! {
        static RENDER_CALLED: Cell<bool> = const { Cell::new(false) };
        static RPC_METHODS: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
    }

    fn reset_rpc_trace() {
        RENDER_CALLED.with(|c| c.set(false));
        RPC_METHODS.with(|v| v.borrow_mut().clear());
    }

    fn mismatch_ping() -> Value {
        json!({
            "ok": true,
            "version": "0.0.0-mismatch",
            "protocol": -1,
            "apiVersion": -1,
            "engineHash": "mismatch",
            "buildId": "mismatch"
        })
    }

    fn fake_ensure(_: &Path, _: &Path) -> Result<bool, String> {
        Ok(false)
    }
    fn failing_ensure(_: &Path, _: &Path) -> Result<bool, String> {
        Err("daemon start failed".to_string())
    }
    fn unused_rpc(_: &Path, _: &str, _: Value) -> Result<Value, String> {
        panic!("unexpected rpc call")
    }
    fn echo_rpc(_: &Path, method: &str, params: Value) -> Result<Value, String> {
        Ok(json!({ "method": method, "params": params }))
    }
    fn error_rpc(_: &Path, method: &str, params: Value) -> Result<Value, String> {
        if method == "session.script" {
            Err(r#"{"kind":"compile","error":"bad song","rolledBack":true}"#.to_string())
        } else if method == "session.source" {
            Err("source unavailable".to_string())
        } else {
            Ok(json!({ "method": method, "params": params }))
        }
    }
    fn failing_ping_rpc(_: &Path, method: &str, _: Value) -> Result<Value, String> {
        RPC_METHODS.with(|v| v.borrow_mut().push(method.to_string()));
        if method == "session.render" {
            RENDER_CALLED.with(|c| c.set(true));
        }
        Err("ping failed: connection refused".to_string())
    }
    fn mismatch_ping_rpc(_: &Path, method: &str, params: Value) -> Result<Value, String> {
        RPC_METHODS.with(|v| v.borrow_mut().push(method.to_string()));
        if method == "ping" {
            return Ok(mismatch_ping());
        }
        if method == "session.render" {
            RENDER_CALLED.with(|c| c.set(true));
        }
        Ok(json!({ "method": method, "params": params }))
    }
    fn fake_guide(topic: Option<&str>) -> String {
        format!("guide:{}", topic.unwrap_or("overview"))
    }

    fn deps_guide() -> Deps {
        Deps {
            ensure: fake_ensure,
            rpc: unused_rpc,
            guide: fake_guide,
        }
    }
    fn deps_echo() -> Deps {
        Deps {
            ensure: fake_ensure,
            rpc: echo_rpc,
            guide: fake_guide,
        }
    }
    fn deps_error() -> Deps {
        Deps {
            ensure: fake_ensure,
            rpc: error_rpc,
            guide: fake_guide,
        }
    }
    fn deps_failing_ensure() -> Deps {
        Deps {
            ensure: failing_ensure,
            rpc: unused_rpc,
            guide: fake_guide,
        }
    }
    fn deps_failing_ping() -> Deps {
        Deps {
            ensure: fake_ensure,
            rpc: failing_ping_rpc,
            guide: fake_guide,
        }
    }
    fn deps_mismatch_ping() -> Deps {
        Deps {
            ensure: fake_ensure,
            rpc: mismatch_ping_rpc,
            guide: fake_guide,
        }
    }

    fn call(line: &str, deps: Deps) -> Value {
        handle_line_with(line, Path::new("/tmp/none.sock"), Path::new("/tmp/demo"), deps)
            .expect("expected a response")
    }

    fn content_text(resp: &Value) -> Value {
        let text = resp["result"]["content"][0]["text"]
            .as_str()
            .expect("content text");
        serde_json::from_str(text).expect("content text is JSON")
    }

    #[test]
    fn tools_list_has_21_expected_tools() {
        let tools = tools();
        let arr = tools.as_array().expect("tools array");
        assert_eq!(arr.len(), 21);
        let names: Vec<&str> = arr
            .iter()
            .map(|t| t["name"].as_str().expect("tool name"))
            .collect();
        assert_eq!(
            names,
            vec![
                "session_list",
                "hemiola_guide",
                "engine_info",
                "engine_update_check",
                "engine_update",
                "soundfont_list",
                "instrument_list",
                "instrument_describe",
                "song_analyze",
                "song_validate",
                "song_status",
                "song_source",
                "song_reset",
                "song_script",
                "song_inspect",
                "song_patch",
                "song_events",
                "song_render",
                "song_snapshot_save",
                "song_snapshot_list",
                "song_snapshot_restore",
            ]
        );
        for tool in arr {
            assert_eq!(tool["inputSchema"]["type"], "object");
            assert_eq!(tool["inputSchema"]["additionalProperties"], false);
            assert!(tool["description"].as_str().is_some());
        }
    }

    #[test]
    fn initialize_ping_and_tools_list() {
        let init = call(
            r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}"#,
            deps_failing_ensure(),
        );
        assert_eq!(init["id"], 1);
        assert_eq!(init["result"]["protocolVersion"], "2025-03-26");
        assert_eq!(init["result"]["capabilities"]["tools"], json!({}));
        assert_eq!(init["result"]["serverInfo"]["name"], "hemiola");
        assert_eq!(init["result"]["serverInfo"]["version"], "0.1.0");

        let init_default = call(
            r#"{"jsonrpc":"2.0","id":2,"method":"initialize","params":{}}"#,
            deps_failing_ensure(),
        );
        assert_eq!(init_default["result"]["protocolVersion"], "2024-11-05");

        let ping = call(r#"{"jsonrpc":"2.0","id":3,"method":"ping"}"#, deps_failing_ensure());
        assert_eq!(ping, json!({"jsonrpc":"2.0","id":3,"result":{}}));

        let list = call(r#"{"jsonrpc":"2.0","id":4,"method":"tools/list"}"#, deps_failing_ensure());
        assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 21);
    }

    #[test]
    fn notifications_and_malformed_lines_are_ignored() {
        let sock = Path::new("/tmp/none.sock");
        let demo = Path::new("/tmp/demo");
        let deps = deps_echo();
        assert!(handle_line_with("", sock, demo, deps).is_none());
        assert!(handle_line_with("   ", sock, demo, deps).is_none());
        assert!(handle_line_with("not json", sock, demo, deps).is_none());
        assert!(handle_line_with("[]", sock, demo, deps).is_none());
        assert!(
            handle_line_with(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#, sock, demo, deps)
                .is_none()
        );
        assert!(
            handle_line_with(r#"{"jsonrpc":"2.0","method":"notifications/cancelled"}"#, sock, demo, deps)
                .is_none()
        );
        assert!(
            handle_line_with(r#"{"jsonrpc":"2.0","id":9,"method":"notifications/initialized"}"#, sock, demo, deps)
                .is_none()
        );
    }

    #[test]
    fn unknown_method_returns_32601() {
        let resp = call(r#"{"jsonrpc":"2.0","id":5,"method":"bogus"}"#, deps_guide());
        assert_eq!(resp["id"], 5);
        assert_eq!(resp["error"]["code"], -32601);
        assert_eq!(resp["error"]["message"], "Method not found: bogus");
    }

    #[test]
    fn hemiola_guide_is_served_directly() {
        let resp = call(
            r#"{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"hemiola_guide","arguments":{"topic":"scripting"}}}"#,
            deps_guide(),
        );
        assert!(resp["result"].get("isError").is_none());
        let info = content_text(&resp);
        assert_eq!(info, json!({"topic":"scripting","guide":"guide:scripting"}));

        let resp = call(
            r#"{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"hemiola_guide"}}"#,
            deps_guide(),
        );
        let info = content_text(&resp);
        assert_eq!(info, json!({"topic":"overview","guide":"guide:overview"}));
    }

    #[test]
    fn local_tools_bypass_daemon() {
        let requests = [
            r#"{"jsonrpc":"2.0","id":20,"method":"tools/call","params":{"name":"instrument_list","arguments":{}}}"#,
            r#"{"jsonrpc":"2.0","id":21,"method":"tools/call","params":{"name":"instrument_describe","arguments":{"name":"kick"}}}"#,
            r#"{"jsonrpc":"2.0","id":22,"method":"tools/call","params":{"name":"song_analyze","arguments":{"path":"/tmp/missing.wav"}}}"#,
            r#"{"jsonrpc":"2.0","id":23,"method":"tools/call","params":{"name":"song_validate","arguments":{"source":"","strict":true}}}"#,
        ];
        for req in requests {
            let resp = call(req, deps_failing_ensure());
            let info = content_text(&resp);
            assert_ne!(info.get("error").and_then(Value::as_str), Some("daemon start failed"));
            assert!(
                !info
                    .get("error")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .starts_with("unknown tool:")
            );
        }
    }

    #[test]
    fn engine_info_attaches_daemon_ping_and_offline_note() {
        let expected_ping = mismatch_ping();
        reset_rpc_trace();
        let resp = call(
            r#"{"jsonrpc":"2.0","id":30,"method":"tools/call","params":{"name":"engine_info","arguments":{}}}"#,
            deps_mismatch_ping(),
        );
        assert!(resp["result"].get("isError").is_none());
        let info = content_text(&resp);
        assert_eq!(info["daemon"], expected_ping);
        assert_eq!(info["compatible"], json!(agent::compatible(&expected_ping)));
        RPC_METHODS.with(|v| assert_eq!(*v.borrow(), vec!["ping"]));

        reset_rpc_trace();
        let resp = call(
            r#"{"jsonrpc":"2.0","id":31,"method":"tools/call","params":{"name":"engine_info","arguments":{}}}"#,
            deps_failing_ping(),
        );
        assert!(resp["result"].get("isError").is_none());
        let info = content_text(&resp);
        assert_eq!(info["compatible"], false);
        assert_eq!(info["daemon"]["online"], false);
        assert!(
            info["daemon"]["error"]
                .as_str()
                .unwrap()
                .contains("ping failed")
        );
        assert!(
            info["daemon"]["note"]
                .as_str()
                .unwrap()
                .to_lowercase()
                .contains("offline")
        );
        RPC_METHODS.with(|v| assert_eq!(*v.borrow(), vec!["ping"]));
    }

    #[test]
    fn tool_calls_map_to_daemon_rpc() {
        let resp = call(
            r#"{"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"song_status","arguments":{"name":"work"}}}"#,
            deps_echo(),
        );
        assert_eq!(
            content_text(&resp),
            json!({"method":"session.status","params":{"name":"work"}})
        );

        let resp = call(
            r#"{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"session_list","arguments":{}}}"#,
            deps_echo(),
        );
        assert_eq!(
            content_text(&resp),
            json!({"method":"session.list","params":{}})
        );

        let resp = call(
            r#"{"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"song_events","arguments":{}}}"#,
            deps_echo(),
        );
        assert_eq!(
            content_text(&resp),
            json!({"method":"session.events","params":{"format":"summary"}})
        );

        let resp = call(
            r#"{"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"song_snapshot_save","arguments":{"name":"a"}}}"#,
            deps_echo(),
        );
        assert_eq!(
            content_text(&resp),
            json!({"method":"session.snapshot.save","params":{"name":"a","label":""}})
        );

        let resp = call(
            r#"{"jsonrpc":"2.0","id":12,"method":"tools/call","params":{"name":"song_snapshot_restore","arguments":{"id":"snap1"}}}"#,
            deps_echo(),
        );
        assert_eq!(
            content_text(&resp),
            json!({"method":"session.snapshot.restore","params":{"id":"snap1"}})
        );
    }

    #[test]
    fn session_calls_propagate_startup_errors() {
        let requests = [
            r#"{"jsonrpc":"2.0","id":40,"method":"tools/call","params":{"name":"session_list","arguments":{}}}"#,
            r#"{"jsonrpc":"2.0","id":41,"method":"tools/call","params":{"name":"song_status","arguments":{}}}"#,
            r#"{"jsonrpc":"2.0","id":42,"method":"tools/call","params":{"name":"song_source","arguments":{}}}"#,
            r#"{"jsonrpc":"2.0","id":43,"method":"tools/call","params":{"name":"song_reset","arguments":{}}}"#,
            r#"{"jsonrpc":"2.0","id":44,"method":"tools/call","params":{"name":"song_script","arguments":{"source":"x"}}}"#,
            r#"{"jsonrpc":"2.0","id":45,"method":"tools/call","params":{"name":"song_events","arguments":{}}}"#,
            r#"{"jsonrpc":"2.0","id":46,"method":"tools/call","params":{"name":"song_snapshot_save","arguments":{}}}"#,
            r#"{"jsonrpc":"2.0","id":47,"method":"tools/call","params":{"name":"song_snapshot_list","arguments":{}}}"#,
            r#"{"jsonrpc":"2.0","id":48,"method":"tools/call","params":{"name":"song_snapshot_restore","arguments":{"id":"s1"}}}"#,
        ];
        for req in requests {
            let resp = call(req, deps_failing_ensure());
            assert_eq!(resp["result"]["isError"], true);
            assert_eq!(content_text(&resp), json!({"error":"daemon start failed"}));
        }
    }

    #[test]
    fn song_render_blocks_on_startup_ping_and_mismatch() {
        let resp = call(
            r#"{"jsonrpc":"2.0","id":50,"method":"tools/call","params":{"name":"song_render","arguments":{"name":"s","out":"/tmp/x.wav"}}}"#,
            deps_failing_ensure(),
        );
        assert_eq!(resp["result"]["isError"], true);
        let info = content_text(&resp);
        assert_eq!(info["kind"], "daemon_offline");
        assert_eq!(info["sessionsPreserved"], true);
        assert!(info["error"].as_str().unwrap().contains("daemon start failed"));

        reset_rpc_trace();
        let resp = call(
            r#"{"jsonrpc":"2.0","id":51,"method":"tools/call","params":{"name":"song_render","arguments":{"name":"s","out":"/tmp/x.wav"}}}"#,
            deps_failing_ping(),
        );
        assert_eq!(resp["result"]["isError"], true);
        let info = content_text(&resp);
        assert_eq!(info["kind"], "daemon_offline");
        assert_eq!(info["sessionsPreserved"], true);
        assert!(info["error"].as_str().unwrap().contains("ping failed"));
        RENDER_CALLED.with(|c| assert!(!c.get()));
        RPC_METHODS.with(|v| assert_eq!(*v.borrow(), vec!["ping"]));

        let bad_ping = mismatch_ping();
        assert!(!agent::compatible(&bad_ping));
        reset_rpc_trace();
        let resp = call(
            r#"{"jsonrpc":"2.0","id":52,"method":"tools/call","params":{"name":"song_render","arguments":{"name":"s","out":"/tmp/x.wav"}}}"#,
            deps_mismatch_ping(),
        );
        assert_eq!(resp["result"]["isError"], true);
        let info = content_text(&resp);
        assert_eq!(info["kind"], "daemon_mismatch");
        assert_eq!(info["compatible"], false);
        assert_eq!(info["sessionsPreserved"], true);
        assert_eq!(info["daemon"], bad_ping);
        assert!(info["action"].as_str().is_some_and(|s| !s.is_empty()));
        RENDER_CALLED.with(|c| assert!(!c.get()));
        RPC_METHODS.with(|v| assert_eq!(*v.borrow(), vec!["ping"]));
    }

    #[test]
    fn missing_required_arguments_and_rpc_errors_are_is_error() {
        let resp = call(
            r#"{"jsonrpc":"2.0","id":14,"method":"tools/call","params":{"name":"song_script","arguments":{}}}"#,
            deps_echo(),
        );
        assert_eq!(resp["result"]["isError"], true);
        let info = content_text(&resp);
        assert_eq!(info["error"], "missing required argument: source");

        let resp = call(
            r#"{"jsonrpc":"2.0","id":15,"method":"tools/call","params":{"name":"song_script","arguments":{"source":"x"}}}"#,
            deps_error(),
        );
        assert_eq!(resp["result"]["isError"], true);
        assert_eq!(
            content_text(&resp),
            json!({"kind":"compile","error":"bad song","rolledBack":true})
        );

        let resp = call(
            r#"{"jsonrpc":"2.0","id":16,"method":"tools/call","params":{"name":"song_source","arguments":{}}}"#,
            deps_error(),
        );
        assert_eq!(resp["result"]["isError"], true);
        assert_eq!(content_text(&resp), json!({"error":"source unavailable"}));

        let resp = call(
            r#"{"jsonrpc":"2.0","id":17,"method":"tools/call","params":{"name":"nope"}}"#,
            deps_error(),
        );
        assert_eq!(resp["result"]["isError"], true);
        assert_eq!(content_text(&resp), json!({"error":"unknown tool: nope"}));
    }

    #[test]
    fn engine_info_exposes_phase_preserving_metadata() {
        let list = call(
            r#"{"jsonrpc":"2.0","id":60,"method":"tools/list"}"#,
            deps_failing_ensure(),
        );
        let engine_tool = list["result"]["tools"]
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["name"] == "engine_info")
            .expect("engine_info tool");
        let desc = engine_tool["description"].as_str().unwrap();
        assert!(desc.contains("phasePreserving"));
        assert!(desc.contains(".s16le"));
        assert!(desc.contains("HSP1"));

        let resp = call(
            r#"{"jsonrpc":"2.0","id":61,"method":"tools/call","params":{"name":"engine_info","arguments":{}}}"#,
            deps_failing_ping(),
        );
        assert!(resp["result"].get("isError").is_none());
        let info = content_text(&resp);
        assert_eq!(info["protocol"], 1);
        assert_eq!(info["backend"], "Blood");
        assert_eq!(info["sampler"], "PCM16 WAV, HSP1, SF2, SFZ, convolution");
        assert_eq!(info["catalogVersion"], 2);
        assert_eq!(info["nativeUpdater"], true);
        let pp = &info["phasePreserving"];
        assert_eq!(pp["extension"], ".s16le");
        assert_eq!(pp["requiresSourceAudio"], true);
        assert_eq!(pp["independentSynthesis"], false);
        assert_eq!(pp["params"]["floor"]["default"], 0.2);
        assert_eq!(pp["params"]["cutoffHz"]["default"], 11_200.0);
        assert_eq!(pp["gain"]["samplerGainKey"], false);
        assert_eq!(pp["distinctionFromHsp1"]["hsp1"]["containsWaveform"], false);
        assert_eq!(info["compatible"], false);
    }
}

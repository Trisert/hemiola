//! Warm daemon: Unix-socket NDJSON RPC server + client (auto-start support).
use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::os::unix::fs::{FileTypeExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use crate::sessions::Store;

fn current_uid() -> String {
    if let Ok(m) = fs::metadata("/proc/self") {
        return m.uid().to_string();
    }
    if let Ok(uid) = std::env::var("UID") {
        if !uid.trim().is_empty() {
            return uid.trim().to_string();
        }
    }
    if let Ok(out) = Command::new("id").arg("-u").output() {
        if out.status.success() {
            let s = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !s.is_empty() {
                return s;
            }
        }
    }
    "0".to_string()
}

/// Default socket path: $SB_DAEMON_SOCK or $TMPDIR/hemiola-<uid>.sock.
pub fn socket_path() -> String {
    if let Ok(s) = std::env::var("SB_DAEMON_SOCK") {
        if !s.trim().is_empty() {
            return s;
        }
    }
    let uid = current_uid();
    std::env::temp_dir()
        .join(format!("hemiola-{uid}.sock"))
        .display()
        .to_string()
}

fn error_value(err: &str) -> Value {
    if let Ok(Value::Object(mut m)) = serde_json::from_str::<Value>(err) {
        m.entry("kind".to_string()).or_insert_with(|| json!("Error"));
        if !m.contains_key("message") {
            m.insert("message".into(), json!(err));
        }
        Value::Object(m)
    } else {
        json!({ "kind": "Error", "message": err })
    }
}

fn dispatch(
    store: &mut Store,
    method: &str,
    params: &Value,
    demo_path: &Path,
    started_wall_ms: u64,
    started: Instant,
) -> Result<Value, String> {
    let name = params.get("name").and_then(Value::as_str).unwrap_or("default");
    match method {
        "ping" => Ok(json!({
            "pong": true,
            "engine": crate::agent::info(),
            "pid": std::process::id(),
            "startedAt": started_wall_ms,
            "uptimeMs": started.elapsed().as_millis() as u64,
            "sessions": store.sessions.keys().cloned().collect::<Vec<_>>(),
        })),
        "session.studio" => {
            // Dispatch is serialized: compare and commit under the same store access.
            let status = store.status(name, demo_path)?;
            let action = params["action"].as_str().unwrap_or("read");
            let same = params["rev"] == status["rev"] && params["hash"] == status["sourceHash"];
            if action != "read" && !same {
                return Err("Session changed. Reload the latest revision before applying edits.".into());
            }
            match action {
                "read" => (),
                "apply" => { store.script(name, params["source"].as_str().ok_or("source required")?, demo_path)?; }
                "save" => { store.snapshot_save(name, params["label"].as_str().unwrap_or("Studio"), demo_path)?; }
                "restore" => { store.snapshot_restore(name, params["id"].as_str().ok_or("snapshot required")?, demo_path)?; }
                _ => return Err("unsupported studio action".into()),
            }
            let mut out = if action == "read" { status } else { store.status(name, demo_path)? };
            if !same || action != "read" {
                let session = &store.sessions[name];
                out["source"] = json!(session.source);
                out["song"] = session.song.clone();
                out["ir"] = json!(session.ir);
                if let Some(channels) = out["ir"]["channels"].as_array() {
                    let timbres: Vec<_> = channels.iter().map(crate::bridge::timbre_for).collect();
                    out["timbres"] = json!(timbres);
                }
            }
            Ok(out)
        }
        "session.list" => Ok(store.list()),
        "session.inspect" => store.inspect(name,params),
        "session.patch" => store.patch(name,params,demo_path),
        "session.status" => store.status(name, demo_path),
        "session.source" => store.source(name, demo_path),
        "session.reset" => store.reset(name, demo_path),
        "session.script" => {
            let source = params
                .get("source")
                .and_then(Value::as_str)
                .ok_or_else(|| "source is required".to_string())?;
            let rev = match params.get("rev") { None | Some(Value::Null) => None, Some(v) => Some(v.as_u64().ok_or("rev must be a non-negative integer")?) };
            let hash = match params.get("sourceHash") { None | Some(Value::Null) => None, Some(v) => Some(v.as_str().ok_or("sourceHash must be a string")?) };
            store.script_if_match(name, source, rev, hash, demo_path)
        }
        "session.events" => {
            let format = params.get("format").and_then(Value::as_str).unwrap_or("summary");
            store.events(name, format, demo_path)
        }
        "session.render" => {
            let out = params
                .get("out")
                .and_then(Value::as_str)
                .ok_or_else(|| "out path is required".to_string())?;
            let stem = match params.get("stem") { None | Some(Value::Null) => None, Some(v) => Some(i32::try_from(v.as_i64().ok_or("stem must be an integer")?).map_err(|_| "stem is out of range")?) };
            let include_diagnostics = match params.get("diagnostics") {
                None | Some(Value::Null) => true,
                Some(v) => v.as_bool().ok_or("diagnostics must be a boolean")?,
            };
            store.render_stem_with_diagnostics(name, out, stem, demo_path, include_diagnostics)
        }
        "session.snapshot.save" => {
            let label = params.get("label").and_then(Value::as_str).unwrap_or("");
            store.snapshot_save(name, label, demo_path)
        }
        "session.snapshot.list" => store.snapshot_list(name, demo_path),
        "session.snapshot.restore" => {
            let id = params
                .get("id")
                .and_then(Value::as_str)
                .ok_or_else(|| "snapshot id is required".to_string())?;
            let rev = match params.get("rev") { None | Some(Value::Null) => None, Some(v) => Some(v.as_u64().ok_or("rev must be a non-negative integer")?) };
            let hash = match params.get("sourceHash") { None | Some(Value::Null) => None, Some(v) => Some(v.as_str().ok_or("sourceHash must be a string")?) };
            store.snapshot_restore_if_match(name, id, rev, hash, demo_path)
        }
        other => Err(format!("unknown method: {other}")),
    }
}

fn handle_connection(
    stream: UnixStream,
    store: &mut Store,
    demo_path: &Path,
    started_wall_ms: u64,
    started: Instant,
) -> bool {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));
    let Ok(reader_stream) = stream.try_clone() else {
        return false;
    };
    let mut reader = BufReader::new(reader_stream);
    let mut writer = stream;
    let mut line = String::new();
    loop {
        line.clear();
        match reader.by_ref().take(7 * 1024 * 1024).read_line(&mut line) {
            Ok(_) if !line.ends_with('\n') => return false,
            Ok(0) => return false,
            Ok(_) => {}
            Err(_) => return false,
        }
        let text = line.trim();
        if text.is_empty() {
            continue;
        }
        let req: Value = match serde_json::from_str(text) {
            Ok(v) => v,
            Err(_) => {
                let resp = json!({"ok": false, "error": {"kind": "BadRequest", "message": "invalid JSON"}});
                let _ = writeln!(writer, "{}", resp);
                let _ = writer.flush();
                continue;
            }
        };
        let id = req.get("id").cloned().unwrap_or(Value::Null);
        let method = req.get("method").and_then(Value::as_str).unwrap_or("");
        let params = req.get("params").cloned().unwrap_or_else(|| json!({}));
        if method == "daemon.stop" {
            let resp = json!({"id": id, "ok": true, "result": {"stopping": true}});
            let _ = writeln!(writer, "{}", resp);
            let _ = writer.flush();
            return true;
        }
        crate::render_plan::sampler::reuse::begin();
        let resp = match dispatch(store, method, &params, demo_path, started_wall_ms, started) {
            Ok(mut result) => { if matches!(method,"session.render"|"session.patch"|"session.script") && let Some(stats)=crate::render_plan::sampler::reuse::stats(){result["sampleCache"]=stats;} json!({"id": id, "ok": true, "result": result}) },
            Err(e) => json!({"id": id, "ok": false, "error": error_value(&e)}),
        };
        if writeln!(writer, "{}", resp).is_err() {
            return false;
        }
        let _ = writer.flush();
    }
}

/// Run the daemon server on `sock` until terminated. Holds a Store and loads demo path lazily.
pub fn serve_daemon(sock: &Path, demo_path: &Path) -> Result<(), String> {
    let sock = PathBuf::from(sock);
    if let Some(parent) = sock.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create socket dir: {e}"))?;
    }
    let lock = lock_path(&sock);
    let _server_lock = acquire_server_lock(&lock)?;
    if let Ok(meta) = fs::symlink_metadata(&sock) {
        if !meta.file_type().is_socket() { return Err("refusing to replace non-socket path".into()); }
        match UnixStream::connect(&sock) {
            Err(e) if e.kind() == ErrorKind::ConnectionRefused => {
                let now = fs::symlink_metadata(&sock).map_err(|e|e.to_string())?;
                if (meta.dev(),meta.ino()) != (now.dev(),now.ino()) { return Err("socket changed".into()); }
                fs::remove_file(&sock).map_err(|e|format!("stale socket: {e}"))?;
            }
            _ => return Err("socket in use or inaccessible".into()),
        }
    }
    let listener = UnixListener::bind(&sock).map_err(|e| format!("bind {}: {e}", sock.display()))?;
    let socket_identity = fs::metadata(&sock).map(|m| (m.dev(), m.ino())).ok();
    let _ = fs::set_permissions(&sock, fs::Permissions::from_mode(0o600));
    let pid_path = PathBuf::from(format!("{}.pid", sock.display()));
    let _ = fs::write(&pid_path, std::process::id().to_string());

    let mut store = Store::new();
    let started = Instant::now();
    let started_wall_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);
    // Warm default session like Baku's warm host.
    let _ = store.ensure_session("default", demo_path);
    let mut stop = false;
    for incoming in listener.incoming() {
        match incoming {
            Ok(stream) => {
                if handle_connection(stream, &mut store, demo_path, started_wall_ms, started) {
                    stop = true;
                }
            }
            Err(_) => continue,
        }
        if stop {
            break;
        }
    }
    if let (Some((dev, ino)), Ok(meta)) = (socket_identity, fs::metadata(&sock)) {
        if meta.dev() == dev && meta.ino() == ino {
            let _ = fs::remove_file(&sock);
        }
    }
    let _ = fs::remove_file(&pid_path);
    Ok(())
}

/// True if a daemon answers ping on `sock`.
pub fn is_running(sock: &Path) -> bool {
    let Ok(mut stream) = UnixStream::connect(sock) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));
    let req = json!({"id": 1, "method": "ping", "params": {}});
    if writeln!(stream, "{}", req).is_err() {
        return false;
    }
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    if reader.read_line(&mut line).is_err() {
        return false;
    }
    serde_json::from_str::<Value>(&line)
        .ok()
        .and_then(|v| v.get("result").and_then(|r| r.get("pong")).and_then(Value::as_bool))
        .unwrap_or(false)
}

fn lock_path(sock: &Path) -> PathBuf {
    PathBuf::from(format!("{}.lock", sock.display()))
}

// Keep the inode stable: unlinking a held lock can admit a second owner.
// Closing the descriptor releases the kernel lock even after a crash.
fn open_lock(path: &Path) -> Result<fs::File, String> {
    fs::OpenOptions::new().write(true).create(true).truncate(false).mode(0o600)
        .open(path).map_err(|e| format!("open daemon lock {}: {e}",path.display()))
}

fn acquire_server_lock(lock: &Path) -> Result<fs::File, String> {
    let file = open_lock(lock)?;
    file.try_lock().map_err(|e|format!("daemon ownership lock {}: {e}",lock.display()))?;
    Ok(file)
}

fn acquire_start_lock(sock: &Path, lock: &Path) -> Result<Option<fs::File>, String> {
    let file = open_lock(lock)?;
    let start = Instant::now();
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(Some(file)),
            Err(std::fs::TryLockError::WouldBlock) => {
                if UnixStream::connect(sock).is_ok() { return Ok(None); }
                if start.elapsed() > Duration::from_secs(8) {return Err("daemon startup timed out".into());}
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => return Err(format!("daemon launch lock: {e}")),
        }
    }
}

/// Ensure a daemon is running on `sock`; spawns `<exe> daemon serve --sock <sock>` detached if needed.
/// Returns true if this call spawned the daemon, false if it was already running/started by another caller.
pub fn ensure_daemon(sock: &Path, _demo_path: &Path) -> Result<bool, String> {
    if UnixStream::connect(sock).is_ok() {
        return Ok(false);
    }
    let lock = PathBuf::from(format!("{}.launch.lock",sock.display()));
    let Some(_guard) = acquire_start_lock(sock, &lock)? else {
        return Ok(false);
    };
    if UnixStream::connect(sock).is_ok() {
        return Ok(false);
    }
    let exe = std::env::current_exe().map_err(|e| format!("current_exe: {e}"))?;
    let log_path = PathBuf::from(format!("{}.log", sock.display()));
    let log = fs::OpenOptions::new().create(true).append(true).open(&log_path).ok();
    let mut cmd = Command::new(exe);
    cmd.args(["daemon", "serve", "--sock"])
        .arg(sock)
        .stdin(Stdio::null());
    match log {
        Some(file) => {
            let err = file.try_clone().ok();
            cmd.stdout(Stdio::from(file));
            match err {
                Some(e) => {
                    cmd.stderr(Stdio::from(e));
                }
                None => {
                    cmd.stderr(Stdio::null());
                }
            }
        }
        None => {
            cmd.stdout(Stdio::null()).stderr(Stdio::null());
        }
    }
    cmd.spawn().map_err(|e| format!("spawn daemon: {e}"))?;
    let t0 = Instant::now();
    while t0.elapsed() < Duration::from_secs(6) {
        if is_running(sock) {
            return Ok(true);
        }
        std::thread::sleep(Duration::from_millis(80));
    }
    Err(format!("daemon failed to start; see {}", log_path.display()))
}

/// Send one request over `sock`; returns result or error message.
pub fn rpc(sock: &Path, method: &str, params: Value) -> Result<Value, String> {
    let mut stream = UnixStream::connect(sock).map_err(|e| format!("daemon connection failed: {e}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_secs(if method == "session.render" { 1800 } else { 60 })));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));
    let req = json!({"id": 1, "method": method, "params": params});
    writeln!(stream, "{}", req).map_err(|e| format!("daemon write failed: {e}"))?;
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader
        .read_line(&mut line)
        .map_err(|e| format!("daemon read failed: {e}"))?;
    let msg: Value = serde_json::from_str(line.trim()).map_err(|e| format!("bad daemon response: {e}"))?;
    if msg.get("ok").and_then(Value::as_bool) == Some(true) {
        Ok(msg.get("result").cloned().unwrap_or(Value::Null))
    } else {
        let err = msg.get("error").cloned().unwrap_or_else(|| json!({"kind": "Error", "message": "daemon error"}));
        Err(err.to_string())
    }
}

/// Convenience: ensure daemon and call rpc.
pub fn call(sock: &Path, demo_path: &Path, method: &str, params: Value) -> Result<Value, String> {
    if !is_running(sock) {
        ensure_daemon(sock, demo_path)?;
    }
    rpc(sock, method, params)
}

/// Stop the daemon if running.
pub fn stop_daemon(sock: &Path) -> Result<bool, String> {
    if !is_running(sock) {
        return Ok(false);
    }
    rpc(sock, "daemon.stop", json!({}))?;
    let t0 = Instant::now();
    while t0.elapsed() < Duration::from_secs(2) {
        if !is_running(sock) {
            break;
        }
        std::thread::sleep(Duration::from_millis(60));
    }
    if UnixStream::connect(sock).is_ok() {return Err("daemon did not stop".into());}
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn error_value_parses_json_error() {
        let e = error_value(r#"{"kind":"ExecutionFailure","message":"boom","rolledBack":true}"#);
        assert_eq!(e["kind"], "ExecutionFailure");
        assert_eq!(e["rolledBack"], true);
        let e2 = error_value("plain failure");
        assert_eq!(e2["kind"], "Error");
        assert_eq!(e2["message"], "plain failure");
    }

    #[test]
    fn socket_path_respects_env() {
        let old = std::env::var("SB_DAEMON_SOCK").ok();
        // SAFETY: test-only mutation guarded by this single test; no other test reads this env var.
        unsafe { std::env::set_var("SB_DAEMON_SOCK", "/tmp/hemiola-test-env.sock") };
        assert_eq!(socket_path(), "/tmp/hemiola-test-env.sock");
        // SAFETY: restore previous process environment for this test.
        unsafe {
            match old {
                Some(v) => std::env::set_var("SB_DAEMON_SOCK", v),
                None => std::env::remove_var("SB_DAEMON_SOCK"),
            }
        }
    }

    #[test]
    fn daemon_roundtrip_and_stop() {
        let demo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../runtime/examples/demo-song.js");
        let uniq = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let sock = std::env::temp_dir().join(format!("hemiola-test-{}-{uniq}.sock", std::process::id()));
        let _ = fs::remove_file(&sock);
        let sock2 = sock.clone();
        let demo2 = demo.clone();
        let handle = std::thread::spawn(move || serve_daemon(&sock2, &demo2));

        let mut up = false;
        for _ in 0..60 {
            if is_running(&sock) {
                up = true;
                break;
            }
            std::thread::sleep(Duration::from_millis(50));
        }
        assert!(up, "daemon did not start on test socket");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&sock).unwrap().permissions().mode() & 0o777;
            assert_eq!(mode, 0o600);
        }
        assert!(sock.with_extension("sock.pid").exists() || PathBuf::from(format!("{}.pid", sock.display())).exists());

        let pong = rpc(&sock, "ping", json!({})).unwrap();
        assert_eq!(pong["pong"], true);
        assert!(pong["sessions"].as_array().unwrap().iter().any(|v| v == "default"));
        assert!(pong["uptimeMs"].is_number());

        let status = rpc(&sock, "session.status", json!({"name": "t"})).unwrap();
        assert_eq!(status["name"], "t");
        assert_eq!(status["rev"], 1);

        let err = rpc(&sock, "session.script", json!({"name": "t", "source": "const x = "}))
            .unwrap_err();
        let err_json: Value = serde_json::from_str(&err).unwrap();
        assert_eq!(err_json["rolledBack"], true);
        assert_eq!(err_json["stateUnchanged"], true);

        let bad = rpc(&sock, "session.script", json!({"name": "t", "source": ""})).unwrap_err();
        assert!(bad.contains("source is required"));

        let base = json!({"name":"t", "rev":1, "hash":status["sourceHash"]});
        let unchanged = rpc(&sock, "session.studio", base.clone()).unwrap();
        assert!(unchanged.get("song").is_none());
        let mut update = base.clone();
        update["action"] = json!("apply");
        update["source"] = json!("const x = ");
        assert!(rpc(&sock, "session.studio", update.clone()).unwrap_err().contains("rolledBack"));
        let source = rpc(&sock, "session.source", json!({"name":"t"})).unwrap();
        update["source"] = source["source"].clone();
        assert_eq!(rpc(&sock, "session.studio", update.clone()).unwrap()["rev"], 2);
        assert!(rpc(&sock, "session.studio", update).unwrap_err().contains("Session changed"));
        assert_eq!(rpc(&sock, "session.studio", base).unwrap()["rev"], 2);

        let unknown = rpc(&sock, "nope.method", json!({})).unwrap_err();
        let u: Value = serde_json::from_str(&unknown).unwrap();
        assert_eq!(u["kind"], "Error");

        let stop = rpc(&sock, "daemon.stop", json!({})).unwrap();
        assert_eq!(stop["stopping"], true);
        handle.join().unwrap().unwrap();
        assert!(!sock.exists(), "socket should be unlinked on stop");
        assert!(!PathBuf::from(format!("{}.pid", sock.display())).exists());
    }

    #[test]
    fn active_server_refuses_second_owner_without_replacing_socket() {
        let demo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../runtime/examples/demo-song.js");
        let sock = std::env::temp_dir().join(format!("hemiola-owner-{}-{}.sock", std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        let sock2 = sock.clone();
        let demo2 = demo.clone();
        let handle = std::thread::spawn(move || serve_daemon(&sock2, &demo2));
        for _ in 0..100 {
            if is_running(&sock) { break; }
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(is_running(&sock));
        let before = fs::metadata(&sock).unwrap();
        assert!(serve_daemon(&sock, &demo).is_err());
        let after = fs::metadata(&sock).unwrap();
        assert_eq!((before.dev(), before.ino()), (after.dev(), after.ino()));
        rpc(&sock, "daemon.stop", json!({})).unwrap();
        handle.join().unwrap().unwrap();
    }

    #[test]
    fn session_render_diagnostics_and_legacy_opt_out() {
        let demo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../runtime/examples/demo-song.js");
        let uniq = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let sock = std::env::temp_dir().join(format!("hemiola-diag-{}-{uniq}.sock", std::process::id()));
        let wav = std::env::temp_dir().join(format!("hemiola-diag-{}-{uniq}.wav", std::process::id()));
        let wav_str = wav.to_str().unwrap().to_string();
        let sock2 = sock.clone();
        let demo2 = demo.clone();
        let handle = std::thread::spawn(move || serve_daemon(&sock2, &demo2));
        for _ in 0..100 {
            if is_running(&sock) { break; }
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(is_running(&sock));

        let cold = rpc(&sock, "session.render", json!({"name": "d", "out": wav_str})).unwrap();
        assert_eq!(cold["cached"], false);
        assert!(cold["sampleCache"].is_object());
        assert_eq!(cold["renderDiagnostics"]["format"], "v1");
        assert_eq!(cold["renderDiagnostics"]["cache"]["pcm"], "miss");
        assert_eq!(cold["renderDiagnostics"]["cache"]["premaster"], "skipped");
        assert!(!cold["renderDiagnostics"].to_string().contains(&wav_str));
        assert!(!cold["renderDiagnostics"].to_string().contains(demo.to_str().unwrap()));

        let warm = rpc(&sock, "session.render", json!({"name": "d", "out": wav_str, "diagnostics": true})).unwrap();
        assert_eq!(warm["cached"], true);
        assert_eq!(warm["renderDiagnostics"]["cache"]["pcm"], "hit");
        assert_eq!(warm["renderDiagnostics"]["renderMs"], 0.0);
        assert_eq!(warm["renderDiagnostics"]["dspMs"], 0.0);

        let opt_out = rpc(&sock, "session.render", json!({"name": "d", "out": wav_str, "diagnostics": false})).unwrap();
        assert!(opt_out.get("renderDiagnostics").is_none());
        assert_eq!(opt_out["cached"], true);
        assert_eq!(opt_out["frames"], 384000);
        assert!(opt_out["sampleCache"].is_object());

        let bad = rpc(&sock, "session.render", json!({"name": "d", "out": wav_str, "diagnostics": "yes"})).unwrap_err();
        assert!(bad.contains("diagnostics must be a boolean"));

        rpc(&sock, "daemon.stop", json!({})).unwrap();
        handle.join().unwrap().unwrap();
        fs::remove_file(&wav).ok();
    }
}

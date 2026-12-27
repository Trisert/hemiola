//! Warm daemon: Unix-socket NDJSON RPC server + client (auto-start support).
use serde_json::{json, Value};
use std::fs;
use std::io::{BufRead, BufReader, ErrorKind, Read, Write};
use std::os::unix::fs::{FileTypeExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use crate::sessions::Store;

const PROBE_TIMEOUT: Duration = Duration::from_millis(800);
const MAX_PROBE_LINE_BYTES: u64 = 64 * 1024;
const MAX_REQUEST_LINE_BYTES: u64 = 7 * 1024 * 1024;
const RETAINED_LINE_CAP: usize = 64 * 1024;
const MAX_ACTIVE_FIELD_BYTES: usize = 128;
const MAX_CONN_THREADS: usize = 64;
const MAX_PENDING_REQUESTS: usize = 64;

/// Result of probing a daemon Unix socket within a bounded deadline.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DaemonProbe {
    /// Socket is absent or refuses connections (dead/stale socket).
    NotRunning,
    /// Daemon answered ping (may be idle or busy with an in-flight request).
    Running(Value),
    /// Socket exists or accepted a connection, but peer did not answer with a valid pong.
    Uncertain(String),
}

struct ActiveOp {
    method: String,
    session: String,
    started: Instant,
    started_wall_ms: u64,
}

struct DaemonStatus {
    started_wall_ms: u64,
    started: Instant,
    sessions: Vec<String>,
    active: Option<ActiveOp>,
    queued: usize,
    stopping: bool,
}

struct WorkItem {
    id: Value,
    method: String,
    params: Value,
    reply: mpsc::SyncSender<Value>,
    stop_flushed: Option<mpsc::Receiver<()>>,
}

struct ConnGuard(Arc<AtomicUsize>);

impl Drop for ConnGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

fn now_wall_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn truncate_utf8(s: &str, max_bytes: usize) -> String {
    if s.len() <= max_bytes {
        return s.to_string();
    }
    let mut end = max_bytes;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    let mut out = String::with_capacity(end + 3);
    out.push_str(&s[..end]);
    out.push_str("...");
    out
}

fn is_known_method(method: &str) -> bool {
    matches!(
        method,
        "ping"
            | "daemon.stop"
            | "session.studio"
            | "session.list"
            | "session.inspect"
            | "session.patch"
            | "session.status"
            | "session.source"
            | "session.reset"
            | "session.script"
            | "session.events"
            | "session.render"
            | "session.snapshot.save"
            | "session.snapshot.list"
            | "session.snapshot.restore"
    )
}

fn sanitize_active_method(method: &str) -> String {
    if is_known_method(method) {
        method.to_string()
    } else {
        "unknown".to_string()
    }
}

fn ping_payload(shared: &Mutex<DaemonStatus>) -> Value {
    let (started_wall_ms, uptime_ms, mut sessions, queued, stopping, active) = {
        let guard = shared.lock().unwrap_or_else(|e| e.into_inner());
        let active = guard.active.as_ref().map(|op| {
            (
                op.method.clone(),
                op.session.clone(),
                op.started_wall_ms,
                op.started.elapsed().as_millis() as u64,
            )
        });
        (
            guard.started_wall_ms,
            guard.started.elapsed().as_millis() as u64,
            guard.sessions.clone(),
            guard.queued,
            guard.stopping,
            active,
        )
    };
    let busy = active.is_some() || (queued > 0 && !stopping);
    let mut out = json!({
        "pong": true,
        "engine": crate::agent::info(),
        "pid": std::process::id(),
        "startedAt": started_wall_ms,
        "uptimeMs": uptime_ms,
        "sessions": sessions,
        "queuedRequests": queued,
        "busy": busy,
    });
    if stopping {
        out["stopping"] = json!(true);
    }
    if let Some((method, session, started_at, elapsed_ms)) = active {
        out["activeMethod"] = json!(method);
        out["activeSession"] = json!(session);
        out["activeStartedAt"] = json!(started_at);
        out["activeElapsedMs"] = json!(elapsed_ms);
    }
    const MAX_PING_PAYLOAD_BYTES: usize = (MAX_PROBE_LINE_BYTES as usize) - 1024;
    if serde_json::to_vec(&out).map(|b| b.len()).unwrap_or(usize::MAX) > MAX_PING_PAYLOAD_BYTES {
        let mut truncated = false;
        while !sessions.is_empty() {
            sessions.pop();
            truncated = true;
            out["sessions"] = json!(sessions);
            if serde_json::to_vec(&out).map(|b| b.len()).unwrap_or(usize::MAX) <= MAX_PING_PAYLOAD_BYTES {
                break;
            }
        }
        if truncated {
            out["sessionsTruncated"] = json!(true);
        }
    }
    out
}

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
            "queuedRequests": 0,
            "busy": false,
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

fn try_enqueue_request(
    shared: &Mutex<DaemonStatus>,
    work_tx: &mpsc::SyncSender<WorkItem>,
    item: WorkItem,
) -> Result<(), (&'static str, String)> {
    // Hold `shared` across the check and non-blocking `try_send` so `daemon.stop`
    // cannot slip between enqueue and visibility of `queued`/`active`/`stopping`.
    let mut st = shared.lock().unwrap_or_else(|e| e.into_inner());
    if st.stopping {
        return Err(("DaemonStopping", "daemon is stopping".to_string()));
    }
    let is_stop = item.method == "daemon.stop";
    if is_stop {
        if let Some(ref op) = st.active {
            return Err((
                "Busy",
                format!(
                    "daemon is busy ({} on session '{}', {}ms elapsed); refusing to interrupt active work",
                    op.method,
                    op.session,
                    op.started.elapsed().as_millis()
                ),
            ));
        }
        if st.queued > 0 {
            return Err((
                "Busy",
                format!(
                    "daemon has {} queued request(s); refusing to interrupt pending work",
                    st.queued
                ),
            ));
        }
    }
    match work_tx.try_send(item) {
        Ok(()) => {
            st.queued += 1;
            if is_stop {
                st.stopping = true;
            }
            Ok(())
        }
        Err(mpsc::TrySendError::Full(_)) => Err((
            "Busy",
            "daemon work queue is full; retry after current requests complete".to_string(),
        )),
        Err(mpsc::TrySendError::Disconnected(_)) => {
            Err(("DaemonStopping", "daemon is stopping".to_string()))
        }
    }
}

fn handle_connection(
    stream: UnixStream,
    shared: &Arc<Mutex<DaemonStatus>>,
    work_tx: &mpsc::SyncSender<WorkItem>,
) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(30)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));
    let Ok(reader_stream) = stream.try_clone() else {
        return;
    };
    let mut reader = BufReader::new(reader_stream);
    let mut writer = stream;
    let mut line = String::new();
    loop {
        line.clear();
        match reader.by_ref().take(MAX_REQUEST_LINE_BYTES).read_line(&mut line) {
            Ok(_) if !line.ends_with('\n') => return,
            Ok(0) => return,
            Ok(_) => {}
            Err(_) => return,
        }
        let parsed = {
            let text = line.trim();
            if text.is_empty() {
                if line.capacity() > RETAINED_LINE_CAP {
                    line = String::new();
                }
                continue;
            }
            serde_json::from_str::<Value>(text)
        };
        if line.capacity() > RETAINED_LINE_CAP {
            line = String::new();
        }
        let req = match parsed {
            Ok(v) => v,
            Err(_) => {
                let resp = json!({"ok": false, "error": {"kind": "BadRequest", "message": "invalid JSON"}});
                let _ = writeln!(writer, "{}", resp);
                let _ = writer.flush();
                continue;
            }
        };
        let (id, method, params) = match req {
            Value::Object(mut m) => {
                let id = m.remove("id").unwrap_or(Value::Null);
                let method = match m.remove("method") {
                    Some(Value::String(s)) => s,
                    _ => String::new(),
                };
                let params = m.remove("params").unwrap_or_else(|| json!({}));
                (id, method, params)
            }
            _ => (Value::Null, String::new(), json!({})),
        };
        if method == "ping" {
            let resp = json!({"id": id, "ok": true, "result": ping_payload(shared)});
            if writeln!(writer, "{}", resp).is_err() {
                return;
            }
            let _ = writer.flush();
            continue;
        }
        if !is_known_method(&method) {
            let msg = format!("unknown method: {}", truncate_utf8(&method, MAX_ACTIVE_FIELD_BYTES));
            let resp = json!({"id": id, "ok": false, "error": {"kind": "Error", "message": msg}});
            if writeln!(writer, "{}", resp).is_err() {
                return;
            }
            let _ = writer.flush();
            continue;
        }
        let (reply_tx, reply_rx) = mpsc::sync_channel::<Value>(1);
        let (ack, stop_flushed) = if method == "daemon.stop" {
            let (tx, rx) = mpsc::sync_channel(1);
            (Some(tx), Some(rx))
        } else {
            (None, None)
        };
        let item = WorkItem {
            id: id.clone(),
            method,
            params,
            reply: reply_tx,
            stop_flushed,
        };
        let resp = match try_enqueue_request(shared, work_tx, item) {
            Ok(()) => match reply_rx.recv() {
                Ok(v) => v,
                Err(_) => json!({
                    "id": id,
                    "ok": false,
                    "error": {"kind": "DaemonStopping", "message": "daemon is stopping"}
                }),
            },
            Err((kind, message)) => json!({
                "id": id,
                "ok": false,
                "error": {"kind": kind, "message": message}
            }),
        };
        if writeln!(writer, "{}", resp).is_err() {
            return;
        }
        let _ = writer.flush();
        if resp.get("result").and_then(|r| r.get("stopping")).and_then(Value::as_bool) == Some(true) {
            if let Some(tx) = ack { let _ = tx.send(()); }
            return;
        }
    }
}

/// Run the daemon server on `sock` until terminated. Holds a Store and loads demo path lazily.
/// Answers `ping` out-of-band so callers can distinguish a busy render daemon from a stalled peer.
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
    let started_wall_ms = now_wall_ms();
    // Warm default session like Baku's warm host.
    let _ = store.ensure_session("default", demo_path);
    let shared = Arc::new(Mutex::new(DaemonStatus {
        started_wall_ms,
        started,
        sessions: store.sessions.keys().cloned().collect(),
        active: None,
        queued: 0,
        stopping: false,
    }));
    let (work_tx, work_rx) = mpsc::sync_channel::<WorkItem>(MAX_PENDING_REQUESTS);
    let shutdown = Arc::new(AtomicBool::new(false));
    let active_conns = Arc::new(AtomicUsize::new(0));
    let accept_handle = {
        let shared_accept = Arc::clone(&shared);
        let work_tx_accept = work_tx.clone();
        let shutdown_accept = Arc::clone(&shutdown);
        let active_conns_accept = Arc::clone(&active_conns);
        thread::spawn(move || {
            for incoming in listener.incoming() {
                if shutdown_accept.load(Ordering::Acquire) {
                    break;
                }
                let Ok(stream) = incoming else {
                    continue;
                };
                if shutdown_accept.load(Ordering::Acquire) {
                    break;
                }
                if active_conns_accept.fetch_add(1, Ordering::AcqRel) >= MAX_CONN_THREADS {
                    active_conns_accept.fetch_sub(1, Ordering::AcqRel);
                    let mut busy_stream = stream;
                    let _ = busy_stream.set_write_timeout(Some(PROBE_TIMEOUT));
                    let resp = json!({
                        "ok": false,
                        "error": {"kind": "Busy", "message": "daemon connection limit reached"}
                    });
                    let _ = writeln!(busy_stream, "{resp}");
                    let _ = busy_stream.flush();
                    continue;
                }
                let guard = ConnGuard(Arc::clone(&active_conns_accept));
                let shared_conn = Arc::clone(&shared_accept);
                let tx_conn = work_tx_accept.clone();
                let _ = thread::spawn(move || {
                    let _guard = guard;
                    handle_connection(stream, &shared_conn, &tx_conn);
                });
            }
        })
    };
    drop(work_tx);

    while let Ok(item) = work_rx.recv() {
        let session_name = truncate_utf8(
            item.params
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("default"),
            MAX_ACTIVE_FIELD_BYTES,
        );
        let stop_action = {
            let mut st = shared.lock().unwrap_or_else(|e| e.into_inner());
            st.queued = st.queued.saturating_sub(1);
            if item.method == "daemon.stop" {
                if st.active.is_some() || st.queued > 0 {
                    st.stopping = false;
                    Some(false)
                } else {
                    st.stopping = true;
                    Some(true)
                }
            } else {
                st.active = Some(ActiveOp {
                    method: sanitize_active_method(&item.method),
                    session: session_name,
                    started: Instant::now(),
                    started_wall_ms: now_wall_ms(),
                });
                None
            }
        };
        if let Some(should_stop) = stop_action {
            let resp = if should_stop {
                json!({"id": item.id, "ok": true, "result": {"stopping": true}})
            } else {
                json!({
                    "id": item.id,
                    "ok": false,
                    "error": {"kind": "Busy", "message": "daemon has active or queued work; refusing to stop"}
                })
            };
            let _ = item.reply.send(resp);
            if should_stop {
                // The CLI process exits as soon as serve_daemon returns. A queued
                // reply alone does not guarantee that the worker wrote it.
                if let Some(rx) = item.stop_flushed {
                    let _ = rx.recv_timeout(PROBE_TIMEOUT);
                }
                break;
            }
            continue;
        }
        crate::render_plan::sampler::reuse::begin();
        let resp = match dispatch(
            &mut store,
            &item.method,
            &item.params,
            demo_path,
            started_wall_ms,
            started,
        ) {
            Ok(mut result) => {
                if matches!(item.method.as_str(), "session.render" | "session.patch" | "session.script")
                    && let Some(stats) = crate::render_plan::sampler::reuse::stats()
                {
                    result["sampleCache"] = stats;
                }
                json!({"id": item.id, "ok": true, "result": result})
            }
            Err(e) => json!({"id": item.id, "ok": false, "error": error_value(&e)}),
        };
        {
            let mut st = shared.lock().unwrap_or_else(|e| e.into_inner());
            st.active = None;
            st.sessions = store.sessions.keys().cloned().collect();
        }
        let _ = item.reply.send(resp);
    }

    shutdown.store(true, Ordering::Release);
    let _ = UnixStream::connect(&sock);
    let _ = accept_handle.join();
    drop(work_rx);
    if let (Some((dev, ino)), Ok(meta)) = (socket_identity, fs::metadata(&sock)) {
        if meta.dev() == dev && meta.ino() == ino {
            let _ = fs::remove_file(&sock);
        }
    }
    let _ = fs::remove_file(&pid_path);
    Ok(())
}

fn remaining_timeout(deadline: Instant) -> Option<Duration> {
    let now = Instant::now();
    if now >= deadline {
        None
    } else {
        Some(deadline - now)
    }
}

fn write_all_with_deadline(
    stream: &mut UnixStream,
    mut data: &[u8],
    deadline: Instant,
) -> Result<(), String> {
    while !data.is_empty() {
        let Some(rem) = remaining_timeout(deadline) else {
            return Err(format!("ping timed out after {}ms", PROBE_TIMEOUT.as_millis()));
        };
        stream
            .set_write_timeout(Some(rem))
            .map_err(|e| format!("ping timeout setup failed: {e}"))?;
        match stream.write(data) {
            Ok(0) => return Err("ping write closed early".into()),
            Ok(n) => data = &data[n..],
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                return Err(format!("ping timed out after {}ms", PROBE_TIMEOUT.as_millis()));
            }
            Err(e) => return Err(format!("ping write failed: {e}")),
        }
    }
    Ok(())
}

fn read_line_with_deadline(
    stream: &mut UnixStream,
    deadline: Instant,
    max_bytes: usize,
) -> Result<String, String> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 4096];
    loop {
        let Some(rem) = remaining_timeout(deadline) else {
            return Err(format!("ping timed out after {}ms", PROBE_TIMEOUT.as_millis()));
        };
        stream
            .set_read_timeout(Some(rem))
            .map_err(|e| format!("ping timeout setup failed: {e}"))?;
        let allowed = max_bytes.saturating_sub(buf.len());
        if allowed == 0 {
            return Err("peer sent truncated or oversized ping response".into());
        }
        let want = chunk.len().min(allowed);
        match stream.read(&mut chunk[..want]) {
            Ok(0) => return Err("peer closed connection without answering ping".into()),
            Ok(n) => {
                if let Some(pos) = chunk[..n].iter().position(|&b| b == b'\n') {
                    buf.extend_from_slice(&chunk[..=pos]);
                    return String::from_utf8(buf)
                        .map_err(|_| "peer returned invalid UTF-8 for ping".into());
                }
                buf.extend_from_slice(&chunk[..n]);
                if buf.len() >= max_bytes {
                    return Err("peer sent truncated or oversized ping response".into());
                }
            }
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(e) if matches!(e.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                return Err(format!("ping timed out after {}ms", PROBE_TIMEOUT.as_millis()));
            }
            Err(e) => return Err(format!("ping read failed: {e}")),
        }
    }
}

/// Probe `sock` with a bounded ping to distinguish dead sockets, live daemons, and uncertain peers.
pub fn probe(sock: &Path) -> DaemonProbe {
    let deadline = Instant::now() + PROBE_TIMEOUT;
    let mut stream = match UnixStream::connect(sock) {
        Ok(s) => s,
        Err(e) if matches!(e.kind(), ErrorKind::NotFound | ErrorKind::ConnectionRefused) => {
            return DaemonProbe::NotRunning;
        }
        Err(e) => return DaemonProbe::Uncertain(format!("connect failed: {e}")),
    };
    let req = format!("{}\n", json!({"id": 1, "method": "ping", "params": {}}));
    if let Err(msg) = write_all_with_deadline(&mut stream, req.as_bytes(), deadline) {
        return DaemonProbe::Uncertain(msg);
    }
    let line = match read_line_with_deadline(&mut stream, deadline, MAX_PROBE_LINE_BYTES as usize) {
        Ok(l) => l,
        Err(msg) => return DaemonProbe::Uncertain(msg),
    };
    let Ok(msg) = serde_json::from_str::<Value>(line.trim()) else {
        return DaemonProbe::Uncertain("peer returned invalid JSON for ping".into());
    };
    if let Some(result) = msg.get("result")
        && result.get("pong").and_then(Value::as_bool) == Some(true)
    {
        DaemonProbe::Running(result.clone())
    } else {
        DaemonProbe::Uncertain("peer did not answer ping with pong:true".into())
    }
}

/// True if a daemon answers ping on `sock`.
pub fn is_running(sock: &Path) -> bool {
    matches!(probe(sock), DaemonProbe::Running(_))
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
                if matches!(probe(sock), DaemonProbe::Running(_)) { return Ok(None); }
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
    match probe(sock) {
        DaemonProbe::Running(_) => return Ok(false),
        DaemonProbe::Uncertain(reason) => {
            return Err(format!(
                "daemon socket {} is uncertain ({reason}); refusing to replace live or unresponsive peer",
                sock.display()
            ));
        }
        DaemonProbe::NotRunning => {}
    }
    let lock = PathBuf::from(format!("{}.launch.lock",sock.display()));
    let Some(_guard) = acquire_start_lock(sock, &lock)? else {
        return Ok(false);
    };
    match probe(sock) {
        DaemonProbe::Running(_) => return Ok(false),
        DaemonProbe::Uncertain(reason) => {
            return Err(format!(
                "daemon socket {} is uncertain ({reason}); refusing to replace live or unresponsive peer",
                sock.display()
            ));
        }
        DaemonProbe::NotRunning => {}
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
    let ping_deadline = (method == "ping").then(|| Instant::now() + PROBE_TIMEOUT);
    let mut stream = UnixStream::connect(sock).map_err(|e| format!("daemon connection failed: {e}"))?;
    let line = if let Some(deadline) = ping_deadline {
        let req = format!("{}\n", json!({"id": 1, "method": method, "params": params}));
        write_all_with_deadline(&mut stream, req.as_bytes(), deadline)?;
        read_line_with_deadline(&mut stream, deadline, MAX_PROBE_LINE_BYTES as usize)
            .map_err(|e| format!("daemon read failed: {e}"))?
    } else {
        let read_timeout = if method == "session.render" {
            Duration::from_secs(1800)
        } else {
            Duration::from_secs(60)
        };
        let _ = stream.set_read_timeout(Some(read_timeout));
        let _ = stream.set_write_timeout(Some(Duration::from_secs(30)));
        let req = json!({"id": 1, "method": method, "params": params});
        writeln!(stream, "{}", req).map_err(|e| format!("daemon write failed: {e}"))?;
        let mut reader = BufReader::new(stream);
        let mut line = String::new();
        reader
            .read_line(&mut line)
            .map_err(|e| format!("daemon read failed: {e}"))?;
        line
    };
    let msg: Value = serde_json::from_str(line.trim()).map_err(|e| format!("bad daemon response: {e}"))?;
    if msg.get("ok").and_then(Value::as_bool) == Some(true) {
        Ok(msg.get("result").cloned().unwrap_or(Value::Null))
    } else {
        let err = msg.get("error").cloned().unwrap_or_else(|| json!({"kind": "Error", "message": "daemon error"}));
        Err(err.to_string())
    }
}

/// Convenience: ensure daemon and call rpc without replacing an uncertain peer.
pub fn call(sock: &Path, demo_path: &Path, method: &str, params: Value) -> Result<Value, String> {
    match probe(sock) {
        DaemonProbe::Running(_) => rpc(sock, method, params),
        DaemonProbe::NotRunning => {
            ensure_daemon(sock, demo_path)?;
            rpc(sock, method, params)
        }
        DaemonProbe::Uncertain(reason) => Err(format!(
            "daemon state on {} is uncertain ({reason}); refusing to replace live or unresponsive peer",
            sock.display()
        )),
    }
}

/// Stop the daemon if running and idle; refuse to interrupt busy or uncertain peers.
pub fn stop_daemon(sock: &Path) -> Result<bool, String> {
    match probe(sock) {
        DaemonProbe::NotRunning => return Ok(false),
        DaemonProbe::Uncertain(reason) => {
            return Err(format!(
                "daemon state on {} is uncertain ({reason}); refusing to stop or signal peer",
                sock.display()
            ));
        }
        DaemonProbe::Running(info) => {
            if info.get("busy").and_then(Value::as_bool) == Some(true)
                || info.get("queuedRequests").and_then(Value::as_u64).unwrap_or(0) > 0
            {
                let method = info.get("activeMethod").and_then(Value::as_str).unwrap_or("unknown");
                let session = info.get("activeSession").and_then(Value::as_str).unwrap_or("default");
                let elapsed_ms = info.get("activeElapsedMs").and_then(Value::as_u64).unwrap_or(0);
                let queued = info.get("queuedRequests").and_then(Value::as_u64).unwrap_or(0);
                return Err(format!(
                    "daemon on {} is busy ({method} on session '{session}', {elapsed_ms}ms elapsed, {queued} queued); refusing to interrupt active work",
                    sock.display()
                ));
            }
        }
    }
    rpc(sock, "daemon.stop", json!({}))?;
    let t0 = Instant::now();
    while t0.elapsed() < Duration::from_secs(2) {
        if matches!(probe(sock), DaemonProbe::NotRunning) {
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
        assert_eq!(pong["busy"], false);
        assert_eq!(pong["queuedRequests"], 0);
        assert!(pong.get("activeMethod").is_none());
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

    #[test]
    fn probe_distinguishes_dead_socket_and_stalled_peer() {
        let demo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../runtime/examples/demo-song.js");
        let uniq = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let missing = std::env::temp_dir().join(format!("hemiola-miss-{}-{uniq}.sock", std::process::id()));
        assert_eq!(probe(&missing), DaemonProbe::NotRunning);

        let stalled = std::env::temp_dir().join(format!("hemiola-stall-{}-{uniq}.sock", std::process::id()));
        let _ = fs::remove_file(&stalled);
        let listener = UnixListener::bind(&stalled).unwrap();
        let before = fs::metadata(&stalled).unwrap();
        let stop_peer = Arc::new(AtomicBool::new(false));
        let stop_peer_t = Arc::clone(&stop_peer);
        let peer_sock = stalled.clone();
        let peer = thread::spawn(move || {
            let mut held = Vec::new();
            for incoming in listener.incoming() {
                if stop_peer_t.load(Ordering::Acquire) {
                    break;
                }
                if let Ok(stream) = incoming {
                    held.push(stream);
                }
            }
            drop(held);
        });

        let t0 = Instant::now();
        match probe(&stalled) {
            DaemonProbe::Uncertain(msg) => assert!(msg.contains("timed out"), "unexpected reason: {msg}"),
            other => panic!("expected Uncertain for stalled peer, got {other:?}"),
        }
        assert!(t0.elapsed() < Duration::from_secs(3), "probe exceeded bounded deadline");
        assert!(!is_running(&stalled));
        assert!(ensure_daemon(&stalled, &demo).unwrap_err().contains("uncertain"));
        assert!(call(&stalled, &demo, "session.status", json!({"name": "s"})).unwrap_err().contains("uncertain"));
        assert!(stop_daemon(&stalled).unwrap_err().contains("uncertain"));
        let after = fs::metadata(&stalled).unwrap();
        assert_eq!((before.dev(), before.ino()), (after.dev(), after.ino()));

        stop_peer.store(true, Ordering::Release);
        let _ = UnixStream::connect(&peer_sock);
        peer.join().unwrap();
        let _ = fs::remove_file(&stalled);
        assert_eq!(probe(&stalled), DaemonProbe::NotRunning);
    }

    #[test]
    fn probe_and_rpc_ping_enforce_absolute_deadline_on_trickle_peer() {
        let uniq = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let sock = std::env::temp_dir().join(format!("hemiola-trickle-{}-{uniq}.sock", std::process::id()));
        let _ = fs::remove_file(&sock);
        let listener = UnixListener::bind(&sock).unwrap();
        let stop_peer = Arc::new(AtomicBool::new(false));
        let stop_peer_t = Arc::clone(&stop_peer);
        let peer_sock = sock.clone();
        let peer = thread::spawn(move || {
            for incoming in listener.incoming() {
                if stop_peer_t.load(Ordering::Acquire) {
                    break;
                }
                if let Ok(mut stream) = incoming {
                    for _ in 0..15 {
                        if stop_peer_t.load(Ordering::Acquire) {
                            break;
                        }
                        if stream.write_all(b"{").is_err() {
                            break;
                        }
                        thread::sleep(Duration::from_millis(200));
                    }
                }
            }
        });

        let t0 = Instant::now();
        match probe(&sock) {
            DaemonProbe::Uncertain(msg) => assert!(msg.contains("timed out"), "unexpected reason: {msg}"),
            other => panic!("expected Uncertain for trickle peer, got {other:?}"),
        }
        assert!(
            t0.elapsed() < Duration::from_millis(1800),
            "trickle probe exceeded absolute deadline: {:?}",
            t0.elapsed()
        );

        let t1 = Instant::now();
        let err = rpc(&sock, "ping", json!({})).unwrap_err();
        assert!(err.contains("timed out"), "unexpected rpc ping error: {err}");
        assert!(
            t1.elapsed() < Duration::from_millis(1800),
            "trickle rpc ping exceeded absolute deadline: {:?}",
            t1.elapsed()
        );

        stop_peer.store(true, Ordering::Release);
        let _ = UnixStream::connect(&peer_sock);
        peer.join().unwrap();
        let _ = fs::remove_file(&sock);
    }

    #[test]
    fn active_op_and_ping_bound_oversized_fields() {
        let huge_method = "m".repeat(70 * 1024);
        let huge_session = "é".repeat(40 * 1024); // multi-byte UTF-8
        let sanitized_method = sanitize_active_method(&huge_method);
        let sanitized_session = truncate_utf8(&huge_session, MAX_ACTIVE_FIELD_BYTES);
        assert_eq!(sanitized_method, "unknown");
        assert!(sanitized_session.len() <= MAX_ACTIVE_FIELD_BYTES + 3);
        assert!(sanitized_session.ends_with("..."));

        let shared = Mutex::new(DaemonStatus {
            started_wall_ms: 0,
            started: Instant::now(),
            sessions: (0..64).map(|i| format!("s{i}-{}", "x".repeat(120))).collect(),
            active: Some(ActiveOp {
                method: sanitized_method,
                session: sanitized_session,
                started: Instant::now(),
                started_wall_ms: 0,
            }),
            queued: 1,
            stopping: false,
        });
        let payload = ping_payload(&shared);
        assert_eq!(payload["pong"], true);
        assert_eq!(payload["busy"], true);
        assert_eq!(payload["activeMethod"], "unknown");
        assert!(
            serde_json::to_vec(&payload).unwrap().len() <= MAX_PROBE_LINE_BYTES as usize - 1024,
            "ping payload exceeded probe limit"
        );
    }

    #[test]
    fn stop_enqueue_race_and_queued_busy_pong() {
        let shared = Mutex::new(DaemonStatus {
            started_wall_ms: 0,
            started: Instant::now(),
            sessions: vec!["default".into()],
            active: None,
            queued: 0,
            stopping: false,
        });
        let (tx, rx) = mpsc::sync_channel::<WorkItem>(MAX_PENDING_REQUESTS);
        let mk = |method: &str| {
            let (rtx, _rrx) = mpsc::sync_channel(1);
            WorkItem {
                id: json!(1),
                method: method.into(),
                params: json!({}),
                reply: rtx,
                stop_flushed: None,
            }
        };

        // Enqueue a render before worker pops it: ping must report busy:true and stop must be rejected.
        try_enqueue_request(&shared, &tx, mk("session.render")).unwrap();
        let p = ping_payload(&shared);
        assert_eq!(p["busy"], true);
        assert_eq!(p["queuedRequests"], 1);
        let (kind, _) = try_enqueue_request(&shared, &tx, mk("daemon.stop")).unwrap_err();
        assert_eq!(kind, "Busy");
        assert!(!shared.lock().unwrap().stopping);

        // Worker drains render -> idle -> stop succeeds and blocks subsequent enqueues atomically.
        let _ = rx.recv().unwrap();
        shared.lock().unwrap().queued = 0;
        try_enqueue_request(&shared, &tx, mk("daemon.stop")).unwrap();
        assert!(shared.lock().unwrap().stopping);
        let (kind2, _) = try_enqueue_request(&shared, &tx, mk("session.render")).unwrap_err();
        assert_eq!(kind2, "DaemonStopping");
    }
}

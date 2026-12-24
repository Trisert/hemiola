//! Static HTTP dev server for the browser workspace (parity with scripts/serve.mjs).
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

const MAX_REQUEST_BYTES: usize = 16 * 1024;
const READ_TIMEOUT: Duration = Duration::from_secs(5);

/// Serve `root/web` plus `/engine.wasm`, `/runtime/song-runtime.js`, `/runtime/examples/*`, `/health` on 127.0.0.1:port.
pub fn serve_http(port: u16, root: &Path) -> Result<(), String> {
    let addr = format!("127.0.0.1:{port}");
    let listener = TcpListener::bind(&addr).map_err(|e| format!("failed to bind {addr}: {e}"))?;
    println!("hem dev server: http://127.0.0.1:{port}/?session=default");
    let _ = std::io::stdout().flush();

    let root = root.to_path_buf();
    for stream in listener.incoming() {
        match stream {
            Ok(stream) => {
                let root = root.clone();
                thread::spawn(move || {
                    let _ = handle_connection(stream, &root);
                });
            }
            Err(_) => continue,
        }
    }
    Ok(())
}

#[derive(Debug, PartialEq, Eq)]
enum Route {
    Health,
    File { path: PathBuf, label: String },
    BadRequest,
    Forbidden,
}

fn mime_for(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    match ext.as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "wasm" => "application/wasm",
        "wav" => "audio/wav",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "md" => "text/markdown; charset=utf-8",
        "ttf" => "font/ttf",
        _ => "application/octet-stream",
    }
}

/// Split off `?query` and `#fragment` from a request target.
fn strip_query(target: &str) -> &str {
    let end = target.find(['?', '#']).unwrap_or(target.len());
    &target[..end]
}

/// Minimal percent-decoding: decode valid `%XX` sequences, keep malformed ones literal.
fn percent_decode(input: &str) -> Vec<u8> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = hex_val(bytes[i + 1]);
            let lo = hex_val(bytes[i + 2]);
            if let (Some(hi), Some(lo)) = (hi, lo) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    out
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Join a safe relative POSIX path onto `base`, rejecting traversal and absolute paths.
fn safe_join(base: &Path, rel: &str) -> Result<PathBuf, ()> {
    if rel.starts_with('/') || rel.contains('\\') || rel.contains('\0') {
        return Err(());
    }
    let mut out = base.to_path_buf();
    for seg in rel.split('/') {
        match seg {
            "" | "." => continue,
            ".." => return Err(()),
            s if s.contains(':') => return Err(()),
            s => out.push(s),
        }
    }
    Ok(out)
}

fn file_route(path: PathBuf, label: &str) -> Route {
    Route::File {
        path,
        label: label.to_string(),
    }
}

/// Resolve a raw request target (path + optional query) to a route.
fn resolve_route(root: &Path, raw_target: &str) -> Route {
    let target = strip_query(raw_target);
    if !target.starts_with('/') {
        return Route::BadRequest;
    }
    let decoded = percent_decode(target);
    let pathname = match String::from_utf8(decoded) {
        Ok(s) => s,
        Err(_) => return Route::BadRequest,
    };
    if pathname.contains('\0') {
        return Route::BadRequest;
    }

    if pathname == "/health" {
        return Route::Health;
    }
    if pathname == "/engine.wasm" {
        return file_route(
            root.join("engine").join("engine.wasm"),
            "engine/engine.wasm",
        );
    }
    if pathname == "/runtime/song-runtime.js" {
        return file_route(
            root.join("runtime").join("song-runtime.js"),
            "runtime/song-runtime.js",
        );
    }
    if let Some(name) = pathname.strip_prefix("/runtime/examples/") {
        if name.is_empty()
            || name == "."
            || name == ".."
            || name.contains('/')
            || name.contains('\\')
        {
            return Route::Forbidden;
        }
        let path = root.join("runtime").join("examples").join(name);
        return file_route(path, &format!("runtime/examples/{name}"));
    }
    if pathname == "/song.json" {
        return file_route(
            root.join("runtime").join("song.json"),
            "runtime/song.json",
        );
    }
    if let Some(name) = pathname.strip_prefix("/songs/") {
        if name.is_empty()
            || name == "."
            || name == ".."
            || name.contains('/')
            || name.contains('\\')
        {
            return Route::Forbidden;
        }
        let path = root.join("songs").join(name);
        return file_route(path, &format!("songs/{name}"));
    }

    // `/` maps to web/index.html; everything else is under web/.
    let rel = if pathname == "/" {
        "index.html".to_string()
    } else {
        pathname.trim_start_matches('/').to_string()
    };
    if rel.split('/').any(|seg| seg == "..") || rel.contains('\\') {
        return Route::Forbidden;
    }
    match safe_join(&root.join("web"), &rel) {
        Ok(path) => file_route(path, &format!("web/{rel}")),
        Err(()) => Route::Forbidden,
    }
}

// A narrow loopback endpoint. Never forward arbitrary RPC methods or output paths.
fn studio(stream: &mut TcpStream, root: &Path, buf: &[u8]) -> std::io::Result<()> {
    let reject = |stream: &mut TcpStream, code| send_response(stream, code, "application/json", br#"{"error":"invalid studio request"}"#, false);
    let Some(end) = buf.windows(4).position(|w| w == b"\r\n\r\n") else { return reject(stream, 400) };
    let header = String::from_utf8_lossy(&buf[..end]);
    let mut fields = std::collections::HashMap::new();
    for line in header.lines().skip(1) {
        let Some((key, value)) = line.split_once(':') else { return reject(stream, 400) };
        if fields.insert(key.trim().to_ascii_lowercase(), value.trim()).is_some() { return reject(stream, 400); }
    }
    let port = stream.local_addr()?.port();
    let host = fields.get("host").copied().unwrap_or("");
    let origin = format!("http://{host}");
    if !(host == format!("127.0.0.1:{port}") || host == format!("localhost:{port}"))
        || fields.get("origin").copied() != Some(origin.as_str())
        || fields.get("content-type") != Some(&"application/json")
        || fields.get("x-hemiola-studio") != Some(&"1") || fields.contains_key("transfer-encoding") {
        return reject(stream, 403);
    }
    let Some(len) = fields.get("content-length").and_then(|s| s.parse::<usize>().ok()).filter(|n| *n <= 1024 * 1024) else { return reject(stream, 400) };
    let mut body = buf[end + 4..].to_vec();
    let have = body.len();
    if have > len { return reject(stream, 400); }
    body.resize(len, 0);
    stream.read_exact(&mut body[have..])?;
    let Ok(params) = serde_json::from_slice::<serde_json::Value>(&body) else { return reject(stream, 400) };
    if !params["name"].as_str().is_some_and(|s| !s.is_empty() && s.len() <= 128) { return reject(stream, 400); }
    let sock = crate::daemon::socket_path();
    let demo = root.join("runtime/examples/demo-song.js");
    let result = crate::daemon::call(Path::new(&sock), &demo, "session.studio", params);
    let (code, value) = match result {
        Ok(data) => (200, data),
        Err(err) => {
            let detail = serde_json::from_str::<serde_json::Value>(&err).unwrap_or_else(|_| serde_json::json!({"message":err}));
            (400, serde_json::json!({"error":detail}))
        }
    };
    send_response(stream, code, "application/json", value.to_string().as_bytes(), false)
}

fn handle_connection(mut stream: TcpStream, root: &Path) -> std::io::Result<()> {
    let _ = stream.set_read_timeout(Some(READ_TIMEOUT));
    let _ = stream.set_write_timeout(Some(READ_TIMEOUT));

    let mut buf = Vec::new();
    let mut chunk = [0u8; 2048];
    loop {
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                buf.extend_from_slice(&chunk[..n]);
                if buf.windows(4).any(|w| w == b"\r\n\r\n")
                    || buf.windows(2).any(|w| w == b"\n\n")
                {
                    break;
                }
                if buf.len() >= MAX_REQUEST_BYTES {
                    break;
                }
            }
            Err(ref e)
                if e.kind() == std::io::ErrorKind::WouldBlock
                    || e.kind() == std::io::ErrorKind::TimedOut =>
            {
                break;
            }
            Err(_) => return Ok(()),
        }
    }
    if buf.is_empty() {
        return Ok(());
    }

    let text = String::from_utf8_lossy(&buf);
    let first_line = text.lines().next().unwrap_or("");
    let mut parts = first_line.split_whitespace();
    let method = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");
    let version = parts.next().unwrap_or("HTTP/1.1");
    if method.is_empty() || target.is_empty() || !version.starts_with("HTTP/") {
        return send_response(&mut stream, 400, "text/plain; charset=utf-8", b"bad request", false);
    }
    if method == "POST" && target == "/api/studio" {
        return studio(&mut stream, root, &buf);
    }
    if method != "GET" && method != "HEAD" {
        return send_response(
            &mut stream,
            405,
            "text/plain; charset=utf-8",
            b"method not allowed",
            false,
        );
    }
    let head_only = method == "HEAD";

    match resolve_route(root, target) {
        Route::BadRequest => send_response(
            &mut stream,
            400,
            "text/plain; charset=utf-8",
            b"bad request",
            head_only,
        ),
        Route::Forbidden => send_response(
            &mut stream,
            403,
            "text/plain; charset=utf-8",
            b"forbidden",
            head_only,
        ),
        Route::Health => send_response(
            &mut stream,
            200,
            "text/plain; charset=utf-8",
            b"ok",
            head_only,
        ),
        Route::File { path, label } => {
            let ok = fs::metadata(&path).map(|m| m.is_file()).unwrap_or(false);
            if !ok {
                let body = format!("not found: {label}");
                return send_response(
                    &mut stream,
                    404,
                    "text/plain; charset=utf-8",
                    body.as_bytes(),
                    head_only,
                );
            }
            match fs::read(&path) {
                Ok(body) => send_response(&mut stream, 200, mime_for(&path), &body, head_only),
                Err(_) => {
                    let body = format!("not found: {label}");
                    send_response(
                        &mut stream,
                        404,
                        "text/plain; charset=utf-8",
                        body.as_bytes(),
                        head_only,
                    )
                }
            }
        }
    }
}

fn status_text(status: u16) -> &'static str {
    match status {
        200 => "OK",
        400 => "Bad Request",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        _ => "Error",
    }
}

fn send_response(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    body: &[u8],
    head_only: bool,
) -> std::io::Result<()> {
    let mut header = format!(
        "HTTP/1.1 {status} {}\r\ncontent-type: {content_type}\r\ncontent-length: {}\r\nx-frame-options: DENY\r\ncache-control: no-store\r\nconnection: close\r\n\r\n",
        status_text(status),
        body.len()
    );
    if status == 405 {
        header = header.replace("connection: close", "allow: GET, HEAD\r\nconnection: close");
    }
    stream.write_all(header.as_bytes())?;
    if !head_only {
        stream.write_all(body)?;
    }
    stream.flush()?;
    let _ = stream.shutdown(std::net::Shutdown::Write);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mime_types_match_serve_mjs() {
        assert_eq!(mime_for(Path::new("a/index.HTML")), "text/html; charset=utf-8");
        assert_eq!(mime_for(Path::new("a.js")), "text/javascript; charset=utf-8");
        assert_eq!(mime_for(Path::new("a.mjs")), "text/javascript; charset=utf-8");
        assert_eq!(mime_for(Path::new("a.css")), "text/css; charset=utf-8");
        assert_eq!(mime_for(Path::new("a.json")), "application/json; charset=utf-8");
        assert_eq!(mime_for(Path::new("a.wasm")), "application/wasm");
        assert_eq!(mime_for(Path::new("a.wav")), "audio/wav");
        assert_eq!(mime_for(Path::new("a.png")), "image/png");
        assert_eq!(mime_for(Path::new("a.svg")), "image/svg+xml");
        assert_eq!(mime_for(Path::new("a.md")), "text/markdown; charset=utf-8");
        assert_eq!(mime_for(Path::new("font.ttf")), "font/ttf");
        assert_eq!(mime_for(Path::new("a.unknown")), "application/octet-stream");
        assert_eq!(mime_for(Path::new("noext")), "application/octet-stream");
    }

    #[test]
    fn percent_decode_minimal() {
        assert_eq!(percent_decode("a%20b"), b"a b");
        assert_eq!(percent_decode("%2e%2E/x"), b"../x");
        assert_eq!(percent_decode("a%zzb"), b"a%zzb");
        assert_eq!(percent_decode("a%2"), b"a%2");
    }

    #[test]
    fn safe_join_blocks_traversal() {
        let base = Path::new("/tmp/root/web");
        assert_eq!(
            safe_join(base, "assets/style.css").unwrap(),
            PathBuf::from("/tmp/root/web/assets/style.css")
        );
        assert!(safe_join(base, "../secret").is_err());
        assert!(safe_join(base, "a/../../b").is_err());
        assert!(safe_join(base, "/etc/passwd").is_err());
        assert!(safe_join(base, "a\\b").is_err());
    }

    #[test]
    fn routes_match_serve_mjs() {
        let root = Path::new("/proj");
        assert_eq!(resolve_route(root, "/health?x=1"), Route::Health);
        assert_eq!(
            resolve_route(root, "/"),
            Route::File {
                path: PathBuf::from("/proj/web/index.html"),
                label: "web/index.html".into(),
            }
        );
        assert_eq!(
            resolve_route(root, "/engine.wasm"),
            Route::File {
                path: PathBuf::from("/proj/engine/engine.wasm"),
                label: "engine/engine.wasm".into(),
            }
        );
        assert_eq!(
            resolve_route(root, "/runtime/song-runtime.js"),
            Route::File {
                path: PathBuf::from("/proj/runtime/song-runtime.js"),
                label: "runtime/song-runtime.js".into(),
            }
        );
        assert_eq!(
            resolve_route(root, "/runtime/examples/foo.json"),
            Route::File {
                path: PathBuf::from("/proj/runtime/examples/foo.json"),
                label: "runtime/examples/foo.json".into(),
            }
        );
        assert_eq!(
            resolve_route(root, "/song.json"),
            Route::File {
                path: PathBuf::from("/proj/runtime/song.json"),
                label: "runtime/song.json".into(),
            }
        );
        assert_eq!(
            resolve_route(root, "/songs/my-track.js"),
            Route::File {
                path: PathBuf::from("/proj/songs/my-track.js"),
                label: "songs/my-track.js".into(),
            }
        );
        assert_eq!(resolve_route(root, "/songs/..%2fREADME.md"), Route::Forbidden);
        assert_eq!(
            resolve_route(root, "/assets/fonts/a%20b.ttf?x=1"),
            Route::File {
                path: PathBuf::from("/proj/web/assets/fonts/a b.ttf"),
                label: "web/assets/fonts/a b.ttf".into(),
            }
        );
        assert_eq!(resolve_route(root, "/runtime/examples/../x"), Route::Forbidden);
        assert_eq!(resolve_route(root, "/runtime/examples/..%2Fx"), Route::Forbidden);
        assert_eq!(resolve_route(root, "/../Cargo.toml"), Route::Forbidden);
        assert_eq!(resolve_route(root, "/%2e%2e/Cargo.toml"), Route::Forbidden);
        assert_eq!(resolve_route(root, "/a/../b"), Route::Forbidden);
        assert_eq!(resolve_route(root, "not-a-path"), Route::BadRequest);
    }
}

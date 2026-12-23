//! hem-rs — native Hemiola CLI: Rust PsychoScript VM + native Blood engine,
//! with guide/analyze/scaffold/serve, warm daemon sessions and MCP stdio server.

use std::env;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Instant;

use serde_json::{json, Value};

use hemiola::{analyze, daemon, engine, guide, mcp, serve, song};

fn repo_root() -> PathBuf {
    if let Ok(r) = env::var("HEMIOLA_ROOT") {
        if !r.trim().is_empty() {
            return PathBuf::from(r);
        }
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .canonicalize()
        .unwrap_or_else(|_| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(".."))
}

fn demo_path() -> PathBuf {
    repo_root().join("runtime/examples/demo-song.js")
}

fn read_source(path: &str) -> Result<String, String> {
    if path == "-" {
        let mut s = String::new();
        std::io::stdin()
            .read_to_string(&mut s)
            .map_err(|e| format!("read stdin: {e}"))?;
        return Ok(s);
    }
    fs::read_to_string(path).map_err(|e| format!("cannot read {path}: {e}"))
}

fn read_stdin() -> Result<String, String> {
    let mut s = String::new();
    std::io::stdin()
        .read_to_string(&mut s)
        .map_err(|e| format!("read stdin: {e}"))?;
    Ok(s)
}

fn print_json(v: &Value) {
    println!("{}", serde_json::to_string_pretty(v).unwrap_or_else(|_| v.to_string()));
}

fn cmd_events(args: &[String]) -> Result<(), String> {
    let mut source_path: Option<&str> = None;
    let mut format = "summary";
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "--format" => {
                i += 1;
                format = args.get(i).map(String::as_str).unwrap_or("summary");
            }
            other if source_path.is_none() => source_path = Some(other),
            other => return Err(format!("unknown argument: {other}")),
        }
        i += 1;
    }
    let path = source_path.ok_or("usage: hem-rs events <song.js> [--format summary|json]")?;
    let source = read_source(path)?;
    let song = song::compile_song(&source)?;
    if format == "json" {
        print_json(&song);
        return Ok(());
    }
    let events = song["events"].as_array().cloned().unwrap_or_default();
    let mut tracks = serde_json::Map::new();
    let mut counts: std::collections::BTreeMap<String, usize> = std::collections::BTreeMap::new();
    for ev in &events {
        let track = ev.get("track").and_then(Value::as_str).unwrap_or("track");
        *counts.entry(track.to_string()).or_default() += 1;
    }
    for (k, v) in counts {
        tracks.insert(k, json!(v));
    }
    let first: Vec<&Value> = events.iter().take(5).collect();
    print_json(&json!({
        "title": song["title"],
        "tempo": song["tempo"],
        "durationSec": song["durationSec"],
        "events": events.len(),
        "tracks": tracks,
        "first": first,
    }));
    Ok(())
}

fn cmd_render(args: &[String]) -> Result<(), String> {
    let mut source_path: Option<String> = None;
    let mut out_wav: Option<String> = None;
    let mut out_json: Option<String> = None;
    let mut quiet = false;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "-o" => {
                i += 1;
                out_wav = args.get(i).cloned();
            }
            "--json" => {
                i += 1;
                out_json = args.get(i).cloned();
            }
            "--quiet" => quiet = true,
            "--sr" => {
                i += 1;
                if args.get(i).map(String::as_str) != Some("48000") {
                    return Err("engine requires sample rate 48000".into());
                }
            }
            other if source_path.is_none() => source_path = Some(other.to_string()),
            other => return Err(format!("unknown argument: {other}")),
        }
        i += 1;
    }
    let src = source_path.ok_or("usage: hem-rs render <song.js> [-o out.wav] [--json song.json]")?;
    let default_out = {
        let stem = Path::new(&src).file_stem().and_then(|s| s.to_str()).unwrap_or("song");
        PathBuf::from("out").join(format!("{stem}.wav"))
    };
    let out_path = out_wav.map(PathBuf::from).unwrap_or(default_out);
    let source = read_source(&src)?;
    let t0 = Instant::now();
    let song = song::compile_song(&source)?;
    let compile_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let rendered = engine::render_song(&song)?;
    engine::write_wav(&out_path, &rendered.pcm, rendered.sr)?;
    if let Some(json_path) = out_json {
        let p = PathBuf::from(json_path);
        if let Some(parent) = p.parent() {
            let _ = fs::create_dir_all(parent);
        }
        fs::write(&p, serde_json::to_string_pretty(&song).unwrap())
            .map_err(|e| format!("write {}: {e}", p.display()))?;
    }
    if quiet {
        println!("{}", out_path.display());
    } else {
        let tracks: Vec<String> = song["events"]
            .as_array()
            .map(|evs| {
                let mut seen = std::collections::BTreeMap::new();
                for ev in evs {
                    if let Some(t) = ev.get("track").and_then(Value::as_str) {
                        seen.insert(t.to_string(), ());
                    }
                }
                seen.into_keys().collect()
            })
            .unwrap_or_default();
        let report = json!({
            "title": song["title"],
            "tempo": song["tempo"],
            "durationSec": song["durationSec"],
            "events": song["events"].as_array().map(Vec::len).unwrap_or(0),
            "tracks": tracks,
            "sampleRate": rendered.sr,
            "frames": rendered.frames,
            "compileMs": engine::round2(compile_ms),
            "renderMs": engine::round2(rendered.render_ms),
            "peak": engine::round4(rendered.peak),
            "rms": engine::round4(rendered.rms),
            "peakDb": rendered.peak_db.map(engine::round2),
            "rmsDb": rendered.rms_db.map(engine::round2),
            "silentPct": engine::round2(rendered.silent_pct),
            "wav": fs::canonicalize(&out_path).unwrap_or_else(|_| out_path.clone()).display().to_string(),
            "wavBytes": fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0),
        });
        print_json(&report);
    }
    Ok(())
}

fn cmd_doctor() -> Result<(), String> {
    let demo = demo_path();
    let source = fs::read_to_string(&demo).map_err(|e| format!("read {}: {e}", demo.display()))?;
    let t0 = Instant::now();
    let song = song::compile_song(&source)?;
    let compile_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let rendered = engine::render_song(&song)?;
    print_json(&json!({
        "ok": true,
        "engine": "blood-native",
        "runtime": "psychoscript-rust",
        "psychoscript": "0.10.3",
        "root": repo_root().display().to_string(),
        "demo": {
            "title": song["title"],
            "events": song["events"].as_array().map(Vec::len).unwrap_or(0),
            "frames": rendered.frames,
            "sampleRate": rendered.sr,
            "peak": engine::round4(rendered.peak),
            "rms": engine::round4(rendered.rms),
            "compileMs": engine::round2(compile_ms),
            "renderMs": engine::round2(rendered.render_ms),
        }
    }));
    Ok(())
}

fn cmd_guide(args: &[String]) -> Result<(), String> {
    let topic = args.first().map(String::as_str);
    println!("{}", guide::guide_for(topic));
    Ok(())
}

fn cmd_describe(args: &[String]) -> Result<(), String> {
    let topic = args.first().ok_or("usage: hem-rs describe <command|topic> (e.g. render, session, song_script)")?;
    println!("{}", guide::guide_for(Some(topic)));
    Ok(())
}

fn cmd_analyze(args: &[String]) -> Result<(), String> {
    let file = args.first().ok_or("usage: hem-rs analyze <file.wav>")?;
    let v = analyze::analyze_wav(Path::new(file))?;
    print_json(&v);
    Ok(())
}

fn cmd_scaffold(args: &[String]) -> Result<(), String> {
    let dest = args.first().ok_or("usage: hem-rs scaffold <out.js>")?;
    let demo = demo_path();
    let content = fs::read_to_string(&demo).map_err(|e| format!("read {}: {e}", demo.display()))?;
    let p = PathBuf::from(dest);
    if let Some(parent) = p.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent).map_err(|e| format!("create dir: {e}"))?;
        }
    }
    fs::write(&p, content).map_err(|e| format!("write {}: {e}", p.display()))?;
    println!("{}", fs::canonicalize(&p).unwrap_or(p).display());
    Ok(())
}

fn cmd_serve(args: &[String]) -> Result<(), String> {
    let port: u16 = args
        .first()
        .map(|s| s.parse().map_err(|_| format!("invalid port: {s}")))
        .transpose()?
        .unwrap_or(8140);
    serve::serve_http(port, &repo_root())
}

fn cmd_daemon(args: &[String]) -> Result<(), String> {
    let sock = PathBuf::from(daemon::socket_path());
    let demo = demo_path();
    match args.first().map(String::as_str).unwrap_or("status") {
        "start" => {
            let started = daemon::ensure_daemon(&sock, &demo)?;
            print_json(&json!({"started": started, "sock": sock.display().to_string()}));
            Ok(())
        }
        "stop" => {
            let stopped = daemon::stop_daemon(&sock)?;
            print_json(&json!({"stopped": stopped}));
            Ok(())
        }
        "status" => {
            if !daemon::is_running(&sock) {
                print_json(&json!({"running": false, "socket": sock.display().to_string()}));
            } else {
                let ping = daemon::rpc(&sock, "ping", json!({}))?;
                let mut obj = json!({"running": true, "socket": sock.display().to_string()});
                if let (Some(dst), Some(src)) = (obj.as_object_mut(), ping.as_object()) {
                    for (k, v) in src {
                        dst.insert(k.clone(), v.clone());
                    }
                }
                print_json(&obj);
            }
            Ok(())
        }
        "serve" => {
            // Hidden command used by ensure_daemon: hem-rs daemon serve --sock PATH
            let mut sock_path = sock;
            let mut i = 1;
            while i < args.len() {
                if args[i] == "--sock" {
                    i += 1;
                    if let Some(p) = args.get(i) {
                        sock_path = PathBuf::from(p);
                    }
                }
                i += 1;
            }
            daemon::serve_daemon(&sock_path, &demo)
        }
        other => Err(format!("usage: hem-rs daemon start|stop|status ({other})")),
    }
}

fn take_flag(args: &mut Vec<String>, name: &str) -> Option<String> {
    if let Some(pos) = args.iter().position(|a| a == name) {
        if pos + 1 < args.len() {
            let v = args.remove(pos + 1);
            args.remove(pos);
            return Some(v);
        }
        args.remove(pos);
    }
    None
}

fn cmd_session(args: &[String]) -> Result<(), String> {
    let mut args: Vec<String> = args.to_vec();
    let name = take_flag(&mut args, "--name").unwrap_or_else(|| "default".to_string());
    let sub = args.first().cloned().unwrap_or_else(|| "status".to_string());
    if args.is_empty() {
        args.push("status".into());
    }
    let rest: Vec<String> = args.iter().skip(1).cloned().collect();
    let sock = PathBuf::from(daemon::socket_path());
    let demo = demo_path();
    match sub.as_str() {
        "list" => print_json(&daemon::call(&sock, &demo, "session.list", json!({}))?),
        "status" => print_json(&daemon::call(&sock, &demo, "session.status", json!({"name": name}))?),
        "source" => print_json(&daemon::call(&sock, &demo, "session.source", json!({"name": name}))?),
        "reset" => print_json(&daemon::call(&sock, &demo, "session.reset", json!({"name": name}))?),
        "events" => {
            let mut rest = rest;
            let format = take_flag(&mut rest, "--format").unwrap_or_else(|| "summary".into());
            print_json(&daemon::call(&sock, &demo, "session.events", json!({"name": name, "format": format}))?);
        }
        "script" => {
            let file = rest.first().ok_or("usage: hem-rs session script <file|-> [--name default]")?;
            let source = if file == "-" { read_stdin()? } else { read_source(file)? };
            match daemon::call(&sock, &demo, "session.script", json!({"name": name, "source": source})) {
                Ok(res) => {
                    let mut out = json!({"ok": true});
                    if let (Some(obj), Some(src)) = (out.as_object_mut(), res.as_object()) {
                        for (k, v) in src {
                            obj.insert(k.clone(), v.clone());
                        }
                    }
                    print_json(&out);
                }
                Err(e) => {
                    // Structured error: {ok:false, error:{...}} on stdout, exit 1.
                    let err_val: Value = serde_json::from_str(&e).unwrap_or_else(|_| json!({"kind": "ScriptError", "message": e}));
                    print_json(&json!({"ok": false, "error": err_val}));
                    return Err(String::new());
                }
            }
        }
        "render" => {
            let mut rest = rest;
            let out = take_flag(&mut rest, "-o").or_else(|| rest.first().cloned()).ok_or("usage: hem-rs session render <out.wav> [--name default]")?;
            let out_abs = fs::canonicalize(Path::new(&out).parent().unwrap_or(Path::new(".")))
                .map(|p| p.join(Path::new(&out).file_name().unwrap_or_default()))
                .unwrap_or_else(|_| std::env::current_dir().map(|d| d.join(&out)).unwrap_or_else(|_| PathBuf::from(&out)));
            print_json(&daemon::call(&sock, &demo, "session.render", json!({"name": name, "out": out_abs.display().to_string()}))?);
        }
        "snapshot" | "snapshots" => {
            let action = rest.first().map(String::as_str).unwrap_or("list");
            match action {
                "save" => {
                    let mut rest = rest[1..].to_vec();
                    let label = take_flag(&mut rest, "--label").unwrap_or_default();
                    print_json(&daemon::call(&sock, &demo, "session.snapshot.save", json!({"name": name, "label": label}))?);
                }
                "list" => print_json(&daemon::call(&sock, &demo, "session.snapshot.list", json!({"name": name}))?),
                "restore" => {
                    let id = rest.get(1).ok_or("usage: hem-rs session snapshot restore <id|label> [--name default]")?;
                    print_json(&daemon::call(&sock, &demo, "session.snapshot.restore", json!({"name": name, "id": id}))?);
                }
                other => return Err(format!("usage: hem-rs session snapshot save|list|restore ({other})")),
            }
        }
        other => return Err(format!("usage: hem-rs session <list|status|script|events|render|source|reset|snapshot> ({other})")),
    }
    Ok(())
}

fn cmd_mcp() -> Result<(), String> {
    let sock = PathBuf::from(daemon::socket_path());
    let demo = demo_path();
    mcp::serve_mcp(&sock, &demo)
}

fn help() {
    println!(
        "hem-rs — Hemiola native Rust host\n\n\
  hem-rs events <song.js> [--format summary|json]\n\
  hem-rs render <song.js> [-o out.wav] [--json song.json] [--quiet]\n\
  hem-rs analyze <file.wav>\n\
  hem-rs scaffold <out.js>\n\
  hem-rs guide [topic]\n\
  hem-rs describe <command|topic>\n\
  hem-rs serve [port]\n\
  hem-rs doctor\n\
\n\
  hem-rs daemon start|stop|status\n\
  hem-rs session list|status|source|reset|events|script|render|snapshot [--name N]\n\
  hem-rs mcp\n\n\
Engine: psychoScript Rust crate + Strudel guest -> Blood native engine (pkg/audio, 48 kHz) -> WAV"
    );
}

fn run() -> Result<(), String> {
    let args: Vec<String> = env::args().skip(1).collect();
    let cmd = args.first().map(String::as_str).unwrap_or("help");
    let rest = if args.len() > 1 { &args[1..] } else { &[] };
    match cmd {
        "events" => cmd_events(rest),
        "render" => cmd_render(rest),
        "analyze" => cmd_analyze(rest),
        "scaffold" => cmd_scaffold(rest),
        "guide" => cmd_guide(rest),
        "describe" => cmd_describe(rest),
        "serve" => cmd_serve(rest),
        "daemon" => cmd_daemon(rest),
        "session" => cmd_session(rest),
        "mcp" => cmd_mcp(),
        "doctor" => cmd_doctor(),
        "help" | "--help" | "-h" => {
            help();
            Ok(())
        }
        other => Err(format!("unknown command: {other} (try hem-rs help)")),
    }
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            if !e.is_empty() {
                eprintln!("hem-rs error: {e}");
            }
            ExitCode::FAILURE
        }
    }
}

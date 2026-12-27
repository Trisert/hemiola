//! hem — native Hemiola CLI: Rust PsychoScript VM + native Blood engine,
//! with guide/analyze/scaffold/serve, warm daemon sessions and MCP stdio server.

use std::env;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Instant;

use serde_json::{json, Value};

use hemiola::{analyze, daemon, engine, guide, ir, mcp, render_plan, serve, song};

fn has_repo_marker(p: &Path) -> bool {
    p.join("runtime/examples/demo-song.js").is_file() && p.join("web/index.html").is_file()
}

fn repo_root() -> PathBuf {
    if let Ok(r) = env::var("HEMIOLA_ROOT") {
        if !r.trim().is_empty() {
            return PathBuf::from(r);
        }
    }
    if let Ok(exe) = env::current_exe() {
        for anc in exe.ancestors().skip(1) {
            if has_repo_marker(anc) {
                return anc.canonicalize().unwrap_or_else(|_| anc.to_path_buf());
            }
        }
    }
    if let Ok(cwd) = env::current_dir() {
        for anc in cwd.ancestors() {
            if has_repo_marker(anc) {
                return anc.canonicalize().unwrap_or_else(|_| anc.to_path_buf());
            }
        }
    }
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .canonicalize()
        .unwrap_or_else(|_| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(".."))
}

fn abs_path(p: &Path) -> PathBuf {
    if p.is_absolute() {
        p.to_path_buf()
    } else {
        env::current_dir().map(|d| d.join(p)).unwrap_or_else(|_| p.to_path_buf())
    }
}

fn demo_path() -> PathBuf {
    repo_root().join("runtime/examples/demo-song.js")
}

fn read_source(path: &str) -> Result<String, String> {
    const LIMIT: u64 = 1024 * 1024;
    let input: Box<dyn Read> = if path == "-" {
        Box::new(std::io::stdin())
    } else {
        Box::new(fs::File::open(path).map_err(|e| format!("cannot read {path}: {e}"))?)
    };
    let mut source = String::new();
    input.take(LIMIT + 1).read_to_string(&mut source).map_err(|e| format!("read {path}: {e}"))?;
    if source.len() as u64 > LIMIT { return Err("script exceeds 1 MiB".into()); }
    Ok(source)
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
    let path = source_path.ok_or("usage: hem events <song.js> [--format summary|json]")?;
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

fn enforce_strict(capabilities: &Value, strict: bool) -> Result<(), String> {
    if strict && let Some(ignored) = capabilities["ignored"].as_array() && !ignored.is_empty() {
        return Err(format!("unsupported project features: {}", capabilities["ignored"]));
    }
    Ok(())
}

fn cmd_pack(args: &[String]) -> Result<(), String> {
    let mut args = args.to_owned();
    let out = take_flag(&mut args, "-o").ok_or("usage: hem pack <project.js> -o <file.hmp2> [--strict]")?;
    let (src, strict) = project_args(&args)?;
    let ir = song::compile_ir_detailed(&read_source(src)?).map_err(|e| e.message)?;
    let capabilities = render_plan::capabilities(&ir);
    enforce_strict(&capabilities, strict)?;
    let plan = render_plan::pack_project(&ir)?;
    check_output(src, Path::new(&out))?;
    engine::atomic_write(Path::new(&out), |file| file.write_all(&plan))?;
    print_json(&json!({"format":"HMP2", "path":out, "bytes":plan.len(), "capabilities":capabilities}));
    Ok(())
}

fn project_args(args: &[String]) -> Result<(&str, bool), String> {
    let mut strict = false;
    let mut file = None;
    for arg in args {
        match arg.as_str() {
            "--strict" => strict = true,
            s if file.is_none() && !s.starts_with("--") => file = Some(s),
            _ => return Err(format!("unexpected argument: {arg}")),
        }
    }
    Ok((file.ok_or("missing project path")?, strict))
}

fn check_output(input: &str, output: &Path) -> Result<(), String> {
    if input != "-" && let (Ok(src), Ok(dst)) = (fs::canonicalize(input), fs::canonicalize(output)) && src == dst {
        return Err("output would overwrite input".into());
    }
    Ok(())
}

fn parse_stem(value: &str) -> Result<i32, String> {
    value.parse::<i32>().ok().filter(|n| (0..256).contains(n)).ok_or_else(|| "--stem requires a channel index (0..255)".into())
}

fn cmd_render(args: &[String]) -> Result<(), String> {
    let mut source_path: Option<String> = None;
    let mut out_wav: Option<String> = None;
    let mut out_json: Option<String> = None;
    let mut quiet = false;
    let mut stem = None;
    let mut strict = false;
    let mut allow_silence = false;
    let mut i = 0;
    while i < args.len() {
        match args[i].as_str() {
            "-o" => {
                i += 1;
                out_wav = Some(args.get(i).ok_or("missing WAV path")?.clone());
            }
            "--json" => {
                i += 1;
                out_json = Some(args.get(i).ok_or("missing JSON path")?.clone());
            }
            "--quiet" => quiet = true,
            "--allow-silence" => allow_silence = true,
            "--strict" => strict = true,
            "--stem" => {
                i += 1;
                stem = Some(parse_stem(args.get(i).ok_or("missing stem index")?)?);
            }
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
    let src = source_path.ok_or("usage: hem render <song.js> [-o out.wav] [--json song.json]")?;
    let default_out = {
        let stem = Path::new(&src).file_stem().and_then(|s| s.to_str()).unwrap_or("song");
        repo_root().join("out").join(format!("{stem}.wav"))
    };
    let out_path = abs_path(&out_wav.map(PathBuf::from).unwrap_or(default_out));
    let source = read_source(&src)?;
    let t0 = Instant::now();
    check_output(&src, &out_path)?;
    let (song, project) = song::compile_for_render(&source).map_err(|e| format!("{}: {}", e.kind, e.message))?;
    let capabilities = project.as_ref().map(|(ir, _)| render_plan::capabilities(ir)).unwrap_or(Value::Null);
    enforce_strict(&capabilities, strict)?;
    let compile_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let v2 = project.is_some();
    let rendered = match project {
        Some((_, packed)) => engine::render_packed(&packed, stem.unwrap_or(-1))?,
        None if stem.is_some() => return Err("--stem requires a v2 project".into()),
        None => engine::render_song(&song)?,
    };
    if rendered.peak == 0.0 && !allow_silence && stem.is_none() {
        return Err("rendered audio is silent (use --allow-silence to accept)".into());
    }
    if let Some(json_path) = out_json {
        let p = abs_path(Path::new(&json_path));
        check_output(&src, &p)?;
        if p == out_path { return Err("WAV and JSON need different output paths".into()); }
        engine::atomic_write(&p, |file| serde_json::to_writer_pretty(file, &song).map_err(std::io::Error::other))?;
    }
    engine::write_wav_channels(&out_path, &rendered.pcm, rendered.sr, rendered.channels)?;
    let out_abs = fs::canonicalize(&out_path).unwrap_or_else(|_| out_path.clone());
    if quiet {
        println!("{}", out_abs.display());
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
            "channels": rendered.channels,
            "backend": if v2 { "blood-hmp2" } else { "blood-v1" },
            "capabilities": capabilities,
            "stem": stem,
            "frames": rendered.frames,
            "compileMs": engine::round2(compile_ms),
            "renderMs": engine::round2(rendered.render_ms),
            "peak": engine::round4(rendered.peak),
            "rms": engine::round4(rendered.rms),
            "peakDb": rendered.peak_db.map(engine::round2),
            "rmsDb": rendered.rms_db.map(engine::round2),
            "silentPct": engine::round2(rendered.silent_pct),
            "wav": out_abs.display().to_string(),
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
    let root = repo_root();
    let engine_lib = if cfg!(target_os = "macos") { "libhem_engine.dylib" } else { "libhem_engine.so" };
    let files = json!({
        "engine": Path::new(env!("CARGO_MANIFEST_DIR")).join("target/engine-native").join(engine_lib).is_file(),
        "browserBundle": root.join("runtime/song-runtime.js").is_file(),
        "frontend": root.join("web/index.html").is_file(),
    });
    let ok = files.as_object().map(|m| m.values().all(|v| v.as_bool() == Some(true))).unwrap_or(false);
    print_json(&json!({
        "ok": ok,
        "host": "native",
        "engine": "blood-native",
        "runtime": "psychoscript-rust",
        "root": root.display().to_string(),
        "files": files,
        "daemon": {"running": daemon::is_running(&PathBuf::from(daemon::socket_path())), "socket": daemon::socket_path()},
        "demo": {
            "title": song["title"],
            "tempo": song["tempo"],
            "events": song["events"].as_array().map(Vec::len).unwrap_or(0),
            "frames": rendered.frames,
            "sampleRate": rendered.sr,
            "peak": engine::round4(rendered.peak),
            "rms": engine::round4(rendered.rms),
            "compileMs": engine::round2(compile_ms),
            "renderMs": engine::round2(rendered.render_ms),
        }
    }));
    if !ok {
        return Err("doctor checks failed".into());
    }
    Ok(())
}

fn cmd_guide(args: &[String]) -> Result<(), String> {
    let topic = args.first().map(String::as_str);
    println!("{}", guide::guide_for(topic));
    Ok(())
}

fn cmd_describe(args: &[String]) -> Result<(), String> {
    let topic = args.first().ok_or("usage: hem describe <command|topic> (e.g. render, session, song_script)")?;
    println!("{}", guide::guide_for(Some(topic)));
    Ok(())
}

fn v1_summary(song: &Value) -> Value {
    let events = song["events"].as_array().cloned().unwrap_or_default();
    let mut counts: std::collections::BTreeMap<String, usize> = std::collections::BTreeMap::new();
    for ev in &events {
        let track = ev.get("track").and_then(Value::as_str).unwrap_or("track");
        *counts.entry(track.to_string()).or_default() += 1;
    }
    let mut tracks = serde_json::Map::new();
    for (k, v) in counts {
        tracks.insert(k, json!(v));
    }
    json!({
        "format": "v1",
        "title": song["title"],
        "tempo": song["tempo"],
        "durationSec": song["durationSec"],
        "events": events.len(),
        "tracks": tracks,
    })
}

fn compile_error_json(e: &song::CompileError) -> Value {
    let location = match e.location {
        Some((line, column)) => json!({"line": line, "column": column}),
        None => Value::Null,
    };
    json!({"kind": e.kind, "message": e.message, "location": location})
}

fn cmd_plan(args: &[String]) -> Result<(), String> {
    let (file, strict) = project_args(args)?;
    let source = read_source(file)?;
    if song::is_v2_source(&source) {
        let ir_value = song::compile_ir_detailed(&source).map_err(|e| format!("{}: {}", e.kind, e.message))?;
        let mut plan = ir::plan_summary(&ir_value)
            .map_err(|issues| issues.iter().map(ToString::to_string).collect::<Vec<_>>().join("\n"))?;
        plan["capabilities"] = render_plan::capabilities(&ir_value);
        enforce_strict(&plan["capabilities"], strict)?;
        render_plan::pack_project(&ir_value)?;
        print_json(&plan);
    } else {
        let compiled = song::compile_song(&source)?;
        print_json(&v1_summary(&compiled));
    }
    Ok(())
}

fn cmd_check(args: &[String]) -> Result<(), String> {
    let (file, strict) = project_args(args)?;
    let source = match read_source(file) {
        Ok(s) => s,
        Err(e) => {
            print_json(&json!({"ok": false, "errors": [{"kind": "IOError", "message": e}]}));
            return Err(String::new());
        }
    };
    if song::is_v2_source(&source) {
        let raw = match song::compile_project_ir(&source) {
            Ok(v) => v,
            Err(e) => {
                print_json(&json!({"ok": false, "format": "v2", "errors": [compile_error_json(&e)]}));
                return Err(String::new());
            }
        };
        match ir::validate(&raw) {
            Ok(()) => {
                let summary = ir::plan_summary(&raw)
                    .map_err(|issues| issues.iter().map(ToString::to_string).collect::<Vec<_>>().join("\n"))?;
                let capabilities = render_plan::capabilities(&raw);
                if let Err(message) = enforce_strict(&capabilities, strict).and_then(|_| render_plan::pack_project(&raw).map(|_| ())) {
                    print_json(&json!({"ok":false,"format":"v2","capabilities":capabilities,"errors":[{"kind":"RenderPlanError","message":message}]}));
                    return Err(String::new());
                }
                let mut out = json!({"ok": true, "format": "v2", "capabilities":capabilities});
                if let (Some(dst), Some(src)) = (out.as_object_mut(), summary.as_object()) {
                    for (k, v) in src { dst.insert(k.clone(), v.clone()); }
                }
                print_json(&out);
                Ok(())
            }
            Err(issues) => {
                let errors: Vec<Value> = issues.iter().map(|i| json!({"kind": "ValidationError", "path": i.path, "message": i.message})).collect();
                print_json(&json!({"ok": false, "format": "v2", "errors": errors}));
                Err(String::new())
            }
        }
    } else {
        match song::compile_song_detailed(&source) {
            Ok(compiled) => {
                let mut summary = v1_summary(&compiled);
                if let Some(obj) = summary.as_object_mut() {
                    obj.insert("ok".into(), json!(true));
                }
                print_json(&summary);
                Ok(())
            }
            Err(e) => {
                print_json(&json!({"ok": false, "format": "v1", "errors": [compile_error_json(&e)]}));
                Err(String::new())
            }
        }
    }
}

fn cmd_analyze(args: &[String]) -> Result<(), String> {
    let file = args.first().ok_or("usage: hem analyze <file.wav>")?;
    let v = analyze::analyze_wav(Path::new(file))?;
    print_json(&v);
    Ok(())
}

fn cmd_scaffold(args: &[String]) -> Result<(), String> {
    let dest = args.first().ok_or("usage: hem scaffold <out.js>")?;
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
            let mut out = json!({"started": started, "sock": sock.display().to_string()});
            if started {
                if let Ok(pid_txt) = fs::read_to_string(format!("{}.pid", sock.display())) {
                    if let Ok(pid) = pid_txt.trim().parse::<u32>() {
                        out["pid"] = json!(pid);
                    }
                }
            }
            print_json(&out);
            Ok(())
        }
        "stop" => {
            if daemon::stop_daemon(&sock)? {
                print_json(&json!({"stopped": true}));
            } else {
                print_json(&json!({"wasRunning": false}));
            }
            Ok(())
        }
        "status" => {
            match daemon::probe(&sock) {
                daemon::DaemonProbe::NotRunning => {
                    print_json(&json!({"running": false, "socket": sock.display().to_string()}));
                    Ok(())
                }
                daemon::DaemonProbe::Running(ping) => {
                    let mut obj = json!({"running": true, "socket": sock.display().to_string()});
                    if let (Some(dst), Some(src)) = (obj.as_object_mut(), ping.as_object()) {
                        for (k, v) in src {
                            dst.insert(k.clone(), v.clone());
                        }
                    }
                    print_json(&obj);
                    Ok(())
                }
                daemon::DaemonProbe::Uncertain(reason) => {
                    print_json(&json!({
                        "running": Value::Null,
                        "status": "uncertain",
                        "socket": sock.display().to_string(),
                        "error": {"kind": "DaemonUncertain", "message": reason},
                    }));
                    Err(String::new())
                }
            }
        }
        "serve" => {
            // Hidden command used by ensure_daemon: hem daemon serve --sock PATH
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
        other => Err(format!("usage: hem daemon start|stop|status ({other})")),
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
    for flag in ["--name", "--rev", "--source-hash", "--stem", "-o"] {
        if let Some(pos) = args.iter().position(|v| v == flag) {
            if args.get(pos+1).is_none_or(|v| v.starts_with("--")) || args.iter().filter(|v| *v == flag).count() != 1 {
                return Err(format!("expected one value for {flag}"));
            }
        }
    }
    let name = take_flag(&mut args, "--name").unwrap_or_else(|| "default".to_string());
    let rev = take_flag(&mut args, "--rev").map(|v| v.parse::<u64>().map_err(|_| "invalid revision")).transpose()?;
    let hash = take_flag(&mut args, "--source-hash");
    if (rev.is_some() || hash.is_some()) && !matches!(args.first().map(String::as_str), Some("script"))
        && !(args.first().is_some_and(|s| s=="snapshot") && args.get(1).is_some_and(|s| s=="restore")) {
        return Err("revision guards require session script or snapshot restore".into());
    }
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
            let file = rest.first().ok_or("usage: hem session script <file|-> [--name default]")?;
            let source = read_source(file)?;
            match daemon::call(&sock, &demo, "session.script", json!({"name": name, "source": source, "rev":rev, "sourceHash":hash})) {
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
            let stem = take_flag(&mut rest, "--stem").map(|v| parse_stem(&v)).transpose()?;
            let out = take_flag(&mut rest, "-o").or_else(|| rest.first().cloned()).ok_or("usage: hem session render <out.wav> [--name default]")?;
            let out_abs = fs::canonicalize(Path::new(&out).parent().unwrap_or(Path::new(".")))
                .map(|p| p.join(Path::new(&out).file_name().unwrap_or_default()))
                .unwrap_or_else(|_| std::env::current_dir().map(|d| d.join(&out)).unwrap_or_else(|_| PathBuf::from(&out)));
            let mut params = json!({"name": name, "out": out_abs.display().to_string()});
            if let Some(index) = stem { params["stem"] = json!(index); }
            print_json(&daemon::call(&sock, &demo, "session.render", params)?);
        }
        "snapshot" | "snapshots" => {
            let action = rest.first().map(String::as_str).unwrap_or("list");
            match action {
                "save" => {
                    let mut rest = rest[1..].to_vec();
                    let label = if let Some(pos) = rest.iter().position(|v| v == "--label") {
                        if rest.get(pos + 1).is_none_or(|v| v.starts_with("--"))
                            || rest.iter().filter(|v| *v == "--label").count() != 1
                        {
                            return Err("expected one value for --label".into());
                        }
                        let v = take_flag(&mut rest, "--label").unwrap_or_default();
                        if !rest.is_empty() {
                            return Err(format!(
                                "usage: hem session snapshot save [--label L] [--name N] (unexpected: {})",
                                rest.join(" ")
                            ));
                        }
                        v
                    } else if rest.is_empty() {
                        String::new()
                    } else {
                        return Err(format!(
                            "usage: hem session snapshot save [--label L] [--name N] (use --label; unexpected: {})",
                            rest.join(" ")
                        ));
                    };
                    print_json(&daemon::call(&sock, &demo, "session.snapshot.save", json!({"name": name, "label": label}))?);
                }
                "list" => print_json(&daemon::call(&sock, &demo, "session.snapshot.list", json!({"name": name}))?),
                "restore" => {
                    let id = rest.get(1).ok_or("usage: hem session snapshot restore <id|label> [--name default]")?;
                    print_json(&daemon::call(&sock, &demo, "session.snapshot.restore", json!({"name": name, "id": id, "rev":rev, "sourceHash":hash}))?);
                }
                other => return Err(format!("usage: hem session snapshot save|list|restore ({other})")),
            }
        }
        other => return Err(format!("usage: hem session <list|status|script|events|render|source|reset|snapshot> ({other})")),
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
        "hem — Hemiola native Rust host\n\n\
  hem events <song.js> [--format summary|json]\n\
  hem pack <project.js> -o <file.hmp2> [--strict]\n\
  hem plan <song.js> [--strict]\n\
  hem check <song.js> [--strict]\n\
  hem render <song.js> [-o out.wav] [--json song.json] [--stem N] [--strict] [--allow-silence] [--quiet]\n\
  hem analyze <file.wav>\n\
  hem scaffold <out.js>\n\
  hem guide [topic]\n\
  hem describe <command|topic>\n\
  hem serve [port]\n\
  hem doctor\n\
  hem version\n\
  hem update [--check | --rollback | --local]\n\
\n\
  hem daemon start|stop|status\n\
  hem session list|status|source|reset|events|script|render|snapshot [--name N]\n\
  hem mcp\n\n\
Engine: psychoScript Rust crate + Strudel guest -> Blood native engine (pkg/audio, 48 kHz) -> WAV"
    );
}

fn run() -> Result<(), String> {
    let args: Vec<String> = env::args().skip(1).collect();
    let cmd = args.first().map(String::as_str).unwrap_or("help");
    let rest = if args.len() > 1 { &args[1..] } else { &[] };
    match cmd {
        "version" | "--version" | "-V" => {
            print_json(&hemiola::agent::info());
            Ok(())
        }
        "update" => {
            let action = match rest {
                [] => "apply",
                [arg] if arg=="--check" => "check",
                [arg] if arg=="--rollback" => "rollback",
                [arg] if arg=="--local" => "local",
                _ => return Err("usage: hem update [--check | --rollback | --local]".into()),
            };
            print_json(&hemiola::update::run(action)?);
            Ok(())
        }
        "events" => cmd_events(rest),
        "pack" => cmd_pack(rest),
        "plan" => cmd_plan(rest),
        "check" => cmd_check(rest),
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
        other => Err(format!("unknown command: {other} (try hem help)")),
    }
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            if !e.is_empty() {
                eprintln!("hem error: {e}");
            }
            ExitCode::FAILURE
        }
    }
}

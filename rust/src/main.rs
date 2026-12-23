//! Hemiola Rust host — native port of the Node CLI/daemon runtime.
//! Runs Strudel songs in the Rust PsychoScript VM (psychoscript crate, like Baku)
//! and renders through the Blood native engine library (pkg/audio voices).

use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Instant;

use psychoscript::{Diagnostic, Limits, Runtime};
use serde_json::{json, Value};

const GUEST_LIB: &str = include_str!("../guest/strudel-guest.js");
const CONVERTER: &str = include_str!("converter.js");
const ENGINE_SR: u32 = 48000;

unsafe extern "C" {
    fn render_events(
        events: *const u8,
        events_len: usize,
        out: *mut f32,
        out_len: usize,
        sample_rate: u32,
    ) -> u32;
}

fn diag_string(d: &Diagnostic) -> String {
    match d.location {
        Some((line, col)) => format!("{}: {}\n    at <program>:{}:{}", d.kind, d.message_lossy(), line, col),
        None => format!("{}: {}", d.kind, d.message_lossy()),
    }
}

fn compile_song(source: &str) -> Result<Value, String> {
    if source.trim().is_empty() {
        return Err("empty song script".into());
    }
    let program = format!("{GUEST_LIB}\n{source}\n{CONVERTER}");
    let runtime = Runtime::make().limits(Limits {
        timeout_ms: Some(8000),
        max_output_bytes: Some(2_000_000),
        max_source_bytes: Some(4_000_000),
        ..Default::default()
    });
    let outcome = runtime.execute(program.as_str());
    let value = match outcome.json() {
        Ok(v) => v,
        Err(d) => return Err(diag_string(&d)),
    };
    if value.get("events").and_then(Value::as_array).is_none() {
        return Err("song script did not return a Song object".into());
    }
    Ok(value)
}

fn read_source(path: &str) -> Result<String, String> {
    fs::read_to_string(path).map_err(|e| format!("cannot read {path}: {e}"))
}

fn song_f64(song: &Value, key: &str) -> Result<f64, String> {
    song.get(key)
        .and_then(Value::as_f64)
        .filter(|v| v.is_finite())
        .ok_or_else(|| format!("song.{key} must be a finite number"))
}

fn pack_events(song: &Value, sr: u32) -> Result<Vec<u8>, String> {
    let events = song
        .get("events")
        .and_then(Value::as_array)
        .ok_or_else(|| "song.events must be an array".to_string())?;
    let mut packed = Vec::with_capacity(events.len() * 32);
    for ev in events {
        let start = ev.get("start").and_then(Value::as_f64).unwrap_or(0.0);
        let dur = ev.get("dur").and_then(Value::as_f64).unwrap_or(0.0);
        let freq = ev.get("freq").and_then(Value::as_f64).unwrap_or(0.0) as f32;
        let gain = ev.get("gain").and_then(Value::as_f64).unwrap_or(0.0) as f32;
        let timbre = (ev.get("timbre").and_then(Value::as_i64).unwrap_or(0) as u32) & 3;
        let start_frame = (start.max(0.0) * sr as f64).round() as u32;
        let length_frames = ((dur.max(0.0) * sr as f64).round().max(1.0)) as u32;
        packed.extend_from_slice(&start_frame.to_le_bytes());
        packed.extend_from_slice(&length_frames.to_le_bytes());
        packed.extend_from_slice(&freq.to_le_bytes());
        packed.extend_from_slice(&gain.to_le_bytes());
        packed.extend_from_slice(&timbre.to_le_bytes());
        packed.extend_from_slice(&0f32.to_le_bytes()); // pan
        packed.extend_from_slice(&[0u8; 8]); // reserved
    }
    Ok(packed)
}

struct Rendered {
    pcm: Vec<f32>,
    frames: usize,
    sr: u32,
    peak: f32,
    rms: f32,
    peak_db: Option<f64>,
    rms_db: Option<f64>,
    silent_pct: f64,
    render_ms: f64,
}

fn render_song(song: &Value) -> Result<Rendered, String> {
    let duration = song_f64(song, "durationSec")?;
    if !(duration > 0.0) {
        return Err("song.durationSec must be > 0".into());
    }
    let sr = ENGINE_SR;
    let frames = ((duration * sr as f64).round() as usize).max(1);
    let packed = pack_events(song, sr)?;
    let mut pcm = vec![0f32; frames];
    let t0 = Instant::now();
    let rc = unsafe {
        render_events(
            packed.as_ptr(),
            packed.len(),
            pcm.as_mut_ptr(),
            pcm.len(),
            sr,
        )
    };
    if rc != 0 {
        return Err(format!("render_events returned {rc}"));
    }
    let render_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let mut peak = 0f32;
    let mut sum_sq = 0f64;
    let mut silent = 0usize;
    for &v in &pcm {
        let a = v.abs();
        if a > peak {
            peak = a;
        }
        sum_sq += (v as f64) * (v as f64);
        if a < 0.001 {
            silent += 1;
        }
    }
    let rms = (sum_sq / pcm.len() as f64).sqrt();
    Ok(Rendered {
        frames,
        sr,
        peak,
        rms: rms as f32,
        peak_db: if peak > 0.0 { Some(20.0 * (peak as f64).log10()) } else { None },
        rms_db: if sum_sq > 0.0 { Some(10.0 * (sum_sq / pcm.len() as f64).log10()) } else { None },
        silent_pct: (silent as f64 / pcm.len() as f64) * 100.0,
        render_ms,
        pcm,
    })
}

fn write_wav(path: &Path, samples: &[f32], sr: u32) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create dir {}: {e}", parent.display()))?;
    }
    let data_len = samples.len() * 2;
    let mut buf = Vec::with_capacity(44 + data_len);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&((36 + data_len) as u32).to_le_bytes());
    buf.extend_from_slice(b"WAVE");
    buf.extend_from_slice(b"fmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes()); // PCM
    buf.extend_from_slice(&1u16.to_le_bytes()); // mono
    buf.extend_from_slice(&sr.to_le_bytes());
    buf.extend_from_slice(&(sr * 2).to_le_bytes());
    buf.extend_from_slice(&2u16.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&(data_len as u32).to_le_bytes());
    for &v in samples {
        let clamped = v.clamp(-1.0, 1.0);
        let s = (clamped * 32767.0).round() as i16;
        buf.extend_from_slice(&s.to_le_bytes());
    }
    fs::write(path, buf).map_err(|e| format!("write {}: {e}", path.display()))
}

fn round4(v: f32) -> f64 {
    ((v as f64) * 10000.0).round() / 10000.0
}
fn round2(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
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
    let song = compile_song(&source)?;
    if format == "json" {
        println!("{}", serde_json::to_string_pretty(&song).unwrap());
        return Ok(());
    }
    let events = song["events"].as_array().cloned().unwrap_or_default();
    let mut tracks: BTreeMap<String, usize> = BTreeMap::new();
    for ev in &events {
        let track = ev.get("track").and_then(Value::as_str).unwrap_or("track");
        *tracks.entry(track.to_string()).or_default() += 1;
    }
    let first: Vec<&Value> = events.iter().take(5).collect();
    let out = json!({
        "title": song["title"],
        "tempo": song["tempo"],
        "durationSec": song["durationSec"],
        "events": events.len(),
        "tracks": tracks,
        "first": first,
    });
    println!("{}", serde_json::to_string_pretty(&out).unwrap());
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
    let song = compile_song(&source)?;
    let compile_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let rendered = render_song(&song)?;
    write_wav(&out_path, &rendered.pcm, rendered.sr)?;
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
                let mut seen = BTreeMap::new();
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
            "compileMs": round2(compile_ms),
            "renderMs": round2(rendered.render_ms),
            "peak": round4(rendered.peak),
            "rms": round4(rendered.rms),
            "peakDb": rendered.peak_db.map(round2),
            "rmsDb": rendered.rms_db.map(round2),
            "silentPct": round2(rendered.silent_pct),
            "wav": fs::canonicalize(&out_path).unwrap_or_else(|_| out_path.clone()).display().to_string(),
            "wavBytes": fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0),
        });
        println!("{}", serde_json::to_string_pretty(&report).unwrap());
    }
    Ok(())
}

fn cmd_doctor() -> Result<(), String> {
    let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..");
    let demo = repo.join("runtime/examples/demo-song.js");
    let source = fs::read_to_string(&demo).map_err(|e| format!("read {}: {e}", demo.display()))?;
    let t0 = Instant::now();
    let song = compile_song(&source)?;
    let compile_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let rendered = render_song(&song)?;
    let report = json!({
        "ok": true,
        "engine": "blood-native",
        "runtime": "psychoscript-rust",
        "psychoscript": "0.10.3",
        "demo": {
            "title": song["title"],
            "events": song["events"].as_array().map(Vec::len).unwrap_or(0),
            "frames": rendered.frames,
            "sampleRate": rendered.sr,
            "peak": round4(rendered.peak),
            "rms": round4(rendered.rms),
            "compileMs": round2(compile_ms),
            "renderMs": round2(rendered.render_ms),
        }
    });
    println!("{}", serde_json::to_string_pretty(&report).unwrap());
    Ok(())
}

fn help() {
    println!(
        "hem-rs — Hemiola Rust host (Strudel + PsychoScript crate + native Blood engine)\n\n\
  hem-rs events <song.js> [--format summary|json]\n\
  hem-rs render <song.js> [-o out.wav] [--json song.json] [--quiet]\n\
  hem-rs doctor\n\
  hem-rs help"
    );
}

fn run() -> Result<(), String> {
    let args: Vec<String> = env::args().skip(1).collect();
    let cmd = args.first().map(String::as_str).unwrap_or("help");
    let rest = if args.len() > 1 { &args[1..] } else { &[] };
    match cmd {
        "events" => cmd_events(rest),
        "render" => cmd_render(rest),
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
            eprintln!("hem-rs error: {e}");
            ExitCode::FAILURE
        }
    }
}

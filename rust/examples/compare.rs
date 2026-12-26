//! Compare two Linux CLI builds, alternating order. No daemon or existing output files.

mod efficiency;

use std::collections::HashMap;
use std::env;
use std::ffi::OsString;
use std::fs;
use std::io::{self, Write};
use std::process::ExitCode;

use efficiency::{MAX_BUFFER_DEFAULT, Meter, TempDir, parse_json, sha256_file};
use serde_json::{Value, json};

const USAGE: &str = "Usage: RUNS=4 cargo run --locked --manifest-path rust/Cargo.toml --example compare -- baseline-hem candidate-hem project.js ...";

fn run() -> Result<bool, String> {
    let mut args = env::args_os().skip(1);
    let base = args.next();
    let candidate = args.next();
    let songs: Vec<OsString> = args.collect();

    let runs = match env::var("RUNS") {
        Ok(raw) => raw.parse::<usize>().map_err(|_| USAGE.to_string())?,
        Err(env::VarError::NotPresent) => 4,
        Err(env::VarError::NotUnicode(_)) => return Err(USAGE.to_string()),
    };

    let (Some(base), Some(candidate)) = (base, candidate) else {
        return Err(USAGE.to_string());
    };
    if songs.is_empty() || !(1..=100).contains(&runs) {
        return Err(USAGE.to_string());
    }

    let dir = TempDir::new("hem-measure-")?;
    let meter = Meter::compile(dir.path())?;
    let out = dir.path().join("take.wav");
    let mut hashes: HashMap<String, String> = HashMap::new();
    let mut mismatch = false;
    let mut stdout = io::stdout().lock();

    for pass in 0..runs {
        for song in &songs {
            let song_str = song.to_string_lossy().into_owned();
            let variants: [(&str, &OsString); 2] = if pass % 2 == 1 {
                [("candidate", &candidate), ("base", &base)]
            } else {
                [("base", &base), ("candidate", &candidate)]
            };
            for (variant, hem) in variants {
                let render_args = vec![
                    OsString::from("render"),
                    song.clone(),
                    OsString::from("-o"),
                    out.as_os_str().to_os_string(),
                ];
                let output = meter.run(hem, &render_args, &[], None, MAX_BUFFER_DEFAULT)?;
                if !output.status.success() {
                    let msg = if output.stderr.is_empty() {
                        "render failed"
                    } else {
                        output.stderr.trim()
                    };
                    return Err(msg.to_string());
                }

                let metrics = output.metrics()?;
                let report = parse_json(&output.stdout, &format!("{variant} render output"))?;
                let field = |name: &str| -> Result<Value, String> {
                    report
                        .get(name)
                        .cloned()
                        .ok_or_else(|| format!("missing field {name:?} in render output"))
                };
                let duration_sec = field("durationSec")?;
                let events = field("events")?;
                let compile_ms = field("compileMs")?;
                let render_ms = field("renderMs")?;

                let hash = sha256_file(&out)?;
                fs::remove_file(&out)
                    .map_err(|e| format!("failed to remove {}: {e}", out.display()))?;

                let equal = match hashes.get(&song_str) {
                    Some(first) => first == &hash,
                    None => {
                        hashes.insert(song_str.clone(), hash.clone());
                        true
                    }
                };
                let row = json!({
                    "pass": pass,
                    "song": song_str,
                    "variant": variant,
                    "wall": metrics.wall,
                    "cpu": metrics.cpu,
                    "rssMiB": metrics.rss_mib(),
                    "durationSec": duration_sec,
                    "events": events,
                    "compileMs": compile_ms,
                    "renderMs": render_ms,
                    "hash": hash,
                    "equal": equal,
                });
                let line = serde_json::to_string(&row)
                    .map_err(|e| format!("failed to encode NDJSON row: {e}"))?;
                writeln!(stdout, "{line}").map_err(|e| format!("failed to write stdout: {e}"))?;
                if !equal {
                    mismatch = true;
                }
            }
        }
    }

    Ok(mismatch)
}

fn main() -> ExitCode {
    match run() {
        Ok(false) => ExitCode::SUCCESS,
        Ok(true) => ExitCode::FAILURE,
        Err(err) => {
            eprintln!("{err}");
            ExitCode::FAILURE
        }
    }
}

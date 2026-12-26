//! Linux offline stress profiles. Original synthetic fixtures, no third-party files or plug-ins.

mod efficiency;

use std::env;
use std::f64::consts::PI;
use std::ffi::OsString;
use std::fmt::Write as _;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::{Duration, Instant};

use efficiency::{
    MAX_BUFFER_STRESS, Meter, parse_json, resolve_path, sha256_file, write_json_pretty_atomic,
    write_mono_wav,
};
use serde_json::{Value, json};

const SAMPLE_RATE: u32 = 48_000;
const FRAMES: usize = SAMPLE_RATE as usize * 16;
const STRESS_TIMEOUT: Duration = Duration::from_secs(600);
const HEADER: &str =
    "// @hemiola 2\nconst p=daw.project({title:'Original stress fixture',tempo:120,bars:8})\n";

struct StressRunner {
    dir: PathBuf,
    hem: OsString,
    meter: Meter,
    rows: Vec<Value>,
}

impl StressRunner {
    fn new(dir: PathBuf, hem: OsString) -> Result<Self, String> {
        fs::create_dir_all(&dir).map_err(|e| format!("failed to create {}: {e}", dir.display()))?;
        let meter = Meter::compile(&dir)?;
        Ok(Self {
            dir,
            hem,
            meter,
            rows: Vec::new(),
        })
    }

    fn record(&mut self, row: Value) -> Result<(), String> {
        self.rows.push(row);
        let value = Value::Array(self.rows.clone());
        write_json_pretty_atomic(&self.dir.join("results.json"), &value)
    }

    fn run_case(
        &mut self,
        id: &str,
        source: &str,
        expect_reject: bool,
    ) -> Result<Option<Vec<u8>>, String> {
        let file = self.dir.join(format!("{id}.js"));
        let out = self.dir.join(format!("{id}.wav"));
        fs::write(&file, source).map_err(|e| format!("failed to write {}: {e}", file.display()))?;

        let args = if expect_reject {
            vec![
                OsString::from("check"),
                file.as_os_str().to_os_string(),
                OsString::from("--strict"),
            ]
        } else {
            vec![
                OsString::from("render"),
                file.as_os_str().to_os_string(),
                OsString::from("--strict"),
                OsString::from("-o"),
                out.as_os_str().to_os_string(),
            ]
        };

        let samples_dir = self.dir.as_os_str();
        let output = self.meter.run(
            &self.hem,
            &args,
            &[("HEMIOLA_SAMPLES", samples_dir)],
            Some(STRESS_TIMEOUT),
            MAX_BUFFER_STRESS,
        )?;

        if expect_reject {
            let report = parse_json(&output.stdout, id)?;
            let reason = report
                .get("errors")
                .and_then(Value::as_array)
                .and_then(|arr| arr.first())
                .and_then(|err| err.get("message"))
                .and_then(Value::as_str)
                .unwrap_or("");
            if output.status.success() || !reason.contains("1..256 channels") {
                return Err(format!("{id}: {reason}"));
            }
            self.record(json!({ "id": id, "rejected": reason }))?;
            return Ok(None);
        }

        if !output.status.success() {
            let tail = tail_chars(&output.stderr, 500);
            return Err(format!("{id}: {tail}"));
        }

        let metrics = output.metrics()?;
        let report = parse_json(&output.stdout, id)?;
        let events = report
            .get("events")
            .cloned()
            .ok_or_else(|| format!("{id}: missing events in render output"))?;
        let peak = report
            .get("peak")
            .and_then(Value::as_f64)
            .ok_or_else(|| format!("{id}: missing peak in render output"))?;
        let rms = report
            .get("rms")
            .and_then(Value::as_f64)
            .ok_or_else(|| format!("{id}: missing rms in render output"))?;
        let compile_ms = report
            .get("compileMs")
            .cloned()
            .ok_or_else(|| format!("{id}: missing compileMs in render output"))?;
        let render_ms = report
            .get("renderMs")
            .cloned()
            .ok_or_else(|| format!("{id}: missing renderMs in render output"))?;

        let wav = fs::read(&out).map_err(|e| format!("failed to read {}: {e}", out.display()))?;
        let hash = sha256_file(&out)?;
        if wav.len() != 44 + FRAMES * 4 || !(peak > 0.0 && rms > 0.0) {
            return Err(format!("Invalid WAV {id}"));
        }

        let mut rail = 0u64;
        for pair in wav[44..].chunks_exact(2) {
            let sample = i16::from_le_bytes([pair[0], pair[1]]);
            if sample.unsigned_abs() >= 32_767 {
                rail += 1;
            }
        }

        self.record(json!({
            "id": id,
            "wall": metrics.wall,
            "cpu": metrics.cpu,
            "peakMiB": metrics.rss_mib(),
            "events": events,
            "peak": peak,
            "rms": rms,
            "rail": rail,
            "compileMs": compile_ms,
            "renderMs": render_ms,
            "hash": hash,
        }))?;
        Ok(Some(wav))
    }

    fn write_mono(&self, name: &str, sample_fn: impl Fn(usize) -> f64) -> Result<(), String> {
        write_mono_wav(&self.dir.join(name), SAMPLE_RATE, FRAMES, sample_fn)
    }

    fn batch(
        &mut self,
        label: &str,
        count: usize,
        width: usize,
        generate: impl Fn(usize, usize) -> String,
        master_fx: bool,
    ) -> Result<(), String> {
        let mut sum = vec![0.0f64; FRAMES * 2];
        let mut high = 0.0f64;
        let start = Instant::now();

        let mut i = 0;
        while i < count {
            let n = width.min(count - i);
            let source = generate(i, n);
            let wav = self
                .run_case(&format!("{label}-{i}"), &source, false)?
                .ok_or_else(|| format!("missing WAV for {label}-{i}"))?;
            for (dst, pair) in sum.iter_mut().zip(wav[44..].chunks_exact(2)) {
                *dst += f64::from(i16::from_le_bytes([pair[0], pair[1]])) / 32_768.0;
            }
            i += width;
        }

        for &a in &sum {
            high = high.max(a.abs());
        }
        if !(high > 0.0 && high.is_finite()) {
            return Err(format!("batch {label} summed to silence or non-finite PCM"));
        }

        for c in 0..2 {
            let name = format!("sum{c}.wav");
            self.write_mono(&name, |idx| sum[idx * 2 + c] * 0.55 / high)?;
        }

        let master_src = fl_source(0, 2, master_fx, true);
        self.run_case(&format!("{label}-master"), &master_src, false)?;

        let prefix = format!("{label}-");
        let matching: Vec<&Value> = self
            .rows
            .iter()
            .filter(|row| {
                row.get("id")
                    .and_then(Value::as_str)
                    .is_some_and(|id| id.starts_with(&prefix))
            })
            .collect();
        let passes = matching.len();
        let wall = start.elapsed().as_secs_f64();
        let cpu: f64 = matching
            .iter()
            .map(|r| r.get("cpu").and_then(Value::as_f64).unwrap_or(0.0))
            .sum();
        let peak_mib = matching
            .iter()
            .map(|r| r.get("peakMiB").and_then(Value::as_f64).unwrap_or(0.0))
            .fold(0.0f64, f64::max);
        let events: u64 = matching[..matching.len().saturating_sub(1)]
            .iter()
            .map(|r| r.get("events").and_then(Value::as_u64).unwrap_or(0))
            .sum();
        let rail: u64 = matching
            .iter()
            .map(|r| r.get("rail").and_then(Value::as_u64).unwrap_or(0))
            .sum();

        self.record(json!({
            "id": label,
            "tracks": count,
            "passes": passes,
            "wall": wall,
            "cpu": cpu,
            "peakMiB": peak_mib,
            "events": events,
            "rail": rail,
        }))
    }
}

fn tail_chars(text: &str, max_chars: usize) -> &str {
    match text.char_indices().rev().nth(max_chars.saturating_sub(1)) {
        Some((idx, _)) => &text[idx..],
        None => text,
    }
}

fn live_source(start: usize, n: usize, voices: usize) -> String {
    format!(
        "{HEADER}for(let i={start};i<{};i++){{\n const id='s'+i\n p.channel(id,{{preset:i%2===0?'fm_warm_pad':'fm_lead',gainDb:-32,pan:(i%11-5)/6,cutoff:3700,drive:0.11,attack:0.01,release:0.02}})\n const notes=[]\n for(let t=0;t<32;t++)for(let v=0;v<{voices};v++)notes.push({{beat:t,dur:0.90,midi:39+(i*5)%24+((t+i)%4)+v*3,vel:0.55}})\n p.pattern(id,{{bars:8}}).notes(id,notes)\n p.clip(id,{{bar:0}})\n p.automate(id+'.cutoff',[{{bar:0,val:1200+i}},{{bar:4,val:4600}},{{bar:8,val:1800}}])\n}}",
        start + n
    )
}

fn fl_source(start: usize, n: usize, fx: bool, master: bool) -> String {
    let mut s = String::from(HEADER);
    for i in start..start + n {
        let chain = if master {
            "master".to_string()
        } else {
            format!("ch{i}")
        };
        if fx && (!master || i == 0) {
            for b in (0..=2).rev() {
                let link = if b < 2 {
                    format!("bus:'{chain}b{}',", b + 1)
                } else {
                    String::new()
                };
                let _ = writeln!(
                    s,
                    "p.bus('{chain}b{b}',{{{link}insert:{{cutoff:{},drive:0.12,comp:{{threshDb:-32,ratio:1.6}}}}}})",
                    9200 - b * 1900
                );
            }
        }
        let fx_part = if fx {
            format!("bus:'{chain}b0',delay:0.125,delayMix:0.18,delayFeedback:0.28,")
        } else {
            String::new()
        };
        let pan = if master {
            (i as i64 * 2 - 1).to_string()
        } else {
            format!("{}", (i as i64 % 9 - 4) as f64 / 5.0)
        };
        let file = if master {
            format!("sum{i}.wav")
        } else {
            format!("in{i}.wav")
        };
        let _ = writeln!(
            s,
            "p.channel('a{i}',{{{fx_part}gainDb:-7,pan:{pan},sampler:{{attack:0,release:0,zones:[{{file:'{file}',root:60}}]}}}})\np.pattern('a{i}',{{bars:8}}).notes('a{i}',[{{beat:0,dur:32,midi:60,vel:1}}])\np.clip('a{i}',{{bar:0}})"
        );
    }
    s
}

fn field_or_null(row: &Value, key: &str) -> Value {
    row.get(key).cloned().unwrap_or(Value::Null)
}

fn run() -> Result<(), String> {
    let mut native = false;
    let mut positional: Vec<OsString> = Vec::new();
    for arg in env::args_os().skip(1) {
        if arg == "--native" {
            native = true;
        } else {
            positional.push(arg);
        }
    }

    let raw_dir = positional
        .first()
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("out/stress"));
    let dir = resolve_path(Path::new(&raw_dir))?;
    let hem = env::var_os("HEM_BIN").unwrap_or_else(|| OsString::from("hem"));

    let mut runner = StressRunner::new(dir, hem)?;

    if native {
        runner.run_case("limit257", &live_source(0, 257, 1), true)?;
        runner.run_case("live134native", &live_source(0, 134, 4), false)?;
    } else {
        runner.run_case("limit257", &live_source(0, 257, 1), true)?;
    }

    for (n, v) in [(4usize, 4usize), (8, 4), (16, 4), (16, 8)] {
        runner.run_case(&format!("native{n}x{v}"), &live_source(0, n, v), false)?;
    }

    for i in 0..36usize {
        let name = format!("in{i}.wav");
        runner.write_mono(&name, |t| {
            let freq = (75 + 17 * i) as f64;
            let phase = 2.0 * PI * freq * t as f64 / SAMPLE_RATE as f64;
            let env = -(((t + 137 * i) % 12_000) as f64) / 5_100.0;
            0.14 * phase.sin() * env.exp()
        })?;
    }

    runner.run_case("channels16wav", &fl_source(0, 16, false, false), false)?;

    if native {
        runner.run_case("flDryNative", &fl_source(0, 36, false, false), false)?;
        runner.run_case("flFxNative", &fl_source(0, 36, true, false), false)?;
        let summary: Vec<Value> = runner
            .rows
            .iter()
            .map(|r| {
                json!([
                    field_or_null(r, "id"),
                    field_or_null(r, "wall"),
                    field_or_null(r, "cpu"),
                    field_or_null(r, "peakMiB"),
                    field_or_null(r, "rail"),
                    field_or_null(r, "events"),
                ])
            })
            .collect();
        println!(
            "{}",
            serde_json::to_string_pretty(&summary)
                .map_err(|e| format!("failed to print summary: {e}"))?
        );
        return Ok(());
    }

    runner.batch("flDry", 36, 4, |i, n| fl_source(i, n, false, false), false)?;
    runner.batch("flFx", 36, 4, |i, n| fl_source(i, n, true, false), true)?;
    runner.batch("live134", 134, 16, |i, n| live_source(i, n, 4), false)?;

    let summary: Vec<Value> = runner
        .rows
        .iter()
        .filter(|r| {
            r.get("passes").is_some()
                || r.get("rejected").is_some()
                || r.get("id")
                    .and_then(Value::as_str)
                    .is_some_and(|id| id.starts_with("native"))
        })
        .map(|r| {
            json!([
                field_or_null(r, "id"),
                field_or_null(r, "wall"),
                field_or_null(r, "cpu"),
                field_or_null(r, "peakMiB"),
                field_or_null(r, "rail"),
                field_or_null(r, "rejected"),
            ])
        })
        .collect();
    println!(
        "{}",
        serde_json::to_string_pretty(&summary)
            .map_err(|e| format!("failed to print summary: {e}"))?
    );
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("{err}");
            ExitCode::FAILURE
        }
    }
}

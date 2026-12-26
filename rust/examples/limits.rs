//! Check event-count and sample-plane capacity limits using synthetic fixtures.

mod efficiency;

use std::env;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::Duration;

use efficiency::{MAX_BUFFER_STRESS, Meter, parse_json, resolve_path, write_json_pretty_atomic};
use serde_json::{Value, json};

const LIMITS_TIMEOUT: Duration = Duration::from_secs(180);

const DENSE_SOURCE: &str = "// @hemiola 2\n\
const p=daw.project({title:'Density',tempo:120,bars:8})\n\
for(let i=0;i<16;i++){\n\
 const id='ch'+i\n\
 p.channel(id,{preset:'fm_lead',gainDb:-35,attack:0.001,release:0.004})\n\
 const events=[]\n\
 for(let t=0;t<512;t++)events.push({beat:t/128,dur:0.006,midi:45+i+t%4,vel:0.58})\n\
 p.pattern(id,{bars:1}).notes(id,events)\n\
 p.clip(id,{bar:0,repeat:8})\n\
}";

fn sampled_source(bars: usize) -> String {
    format!(
        "// @hemiola 2\n\
const p=daw.project({{title:'Sample capacity',tempo:120,bars:{bars}}})\n\
for(let i=0;i<16;i++){{\n\
 const id='ch'+i\n\
 p.channel(id,{{preset:'concert_harp',gainDb:-26}})\n\
 p.pattern(id,{{bars:1}}).notes(id,[{{beat:0,dur:1,midi:50+i}}])\n\
 p.clip(id,{{bar:0,repeat:{bars}}})\n\
}}"
    )
}

struct LimitsRunner {
    dir: PathBuf,
    hem: OsString,
    meter: Meter,
    rows: Vec<Value>,
}

impl LimitsRunner {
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

    fn test(&mut self, id: &str, source: &str, expect: Option<&str>) -> Result<(), String> {
        let file = self.dir.join(format!("{id}.js"));
        fs::write(&file, source).map_err(|e| format!("failed to write {}: {e}", file.display()))?;

        let args = if expect.is_some() {
            vec![
                OsString::from("check"),
                file.as_os_str().to_os_string(),
                OsString::from("--strict"),
            ]
        } else {
            let out = self.dir.join(format!("{id}.wav"));
            vec![
                OsString::from("render"),
                file.as_os_str().to_os_string(),
                OsString::from("--strict"),
                OsString::from("-o"),
                out.as_os_str().to_os_string(),
            ]
        };

        let output = self.meter.run(
            &self.hem,
            &args,
            &[],
            Some(LIMITS_TIMEOUT),
            MAX_BUFFER_STRESS,
        )?;
        let result = parse_json(&output.stdout, id)?;

        if let Some(expected) = expect {
            let message = result
                .get("errors")
                .and_then(Value::as_array)
                .and_then(|arr| arr.first())
                .and_then(|err| err.get("message"))
                .and_then(Value::as_str);
            let Some(message) = message else {
                return Err("expected rejection".to_string());
            };
            if output.status.success() || !message.contains(expected) {
                return Err(message.to_string());
            }
            self.rows.push(json!({ "id": id, "message": message }));
        } else {
            let peak = result.get("peak").and_then(Value::as_f64).unwrap_or(0.0);
            if !output.status.success() || !(peak != 0.0 && peak.is_finite()) {
                let msg = if output.stderr.is_empty() {
                    "silent"
                } else {
                    output.stderr.trim()
                };
                return Err(msg.to_string());
            }
            let metrics = output.metrics()?;
            let events = result.get("events").cloned().unwrap_or(Value::Null);
            let frames = result.get("frames").cloned().unwrap_or(Value::Null);
            let peak_val = result.get("peak").cloned().unwrap_or(Value::Null);
            self.rows.push(json!({
                "id": id,
                "wall": metrics.wall,
                "cpu": metrics.cpu,
                "peakMiB": metrics.rss_mib(),
                "events": events,
                "frames": frames,
                "peak": peak_val,
            }));
        }

        let value = Value::Array(self.rows.clone());
        write_json_pretty_atomic(&self.dir.join("limits.json"), &value)
    }
}

fn run() -> Result<(), String> {
    let raw_dir = env::args_os()
        .nth(1)
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("out/limits"));
    let dir = resolve_path(Path::new(&raw_dir))?;
    let hem = env::var_os("HEM_BIN").unwrap_or_else(|| OsString::from("hem"));

    let mut runner = LimitsRunner::new(dir, hem)?;

    let over_65536 = format!(
        "{DENSE_SOURCE}\np.pattern('extra',{{bars:1}}).notes('ch0',[{{beat:0,dur:1,midi:60}}])\np.clip('extra',{{bar:0}})"
    );
    runner.test("over65536", &over_65536, Some("65536"))?;
    runner.test("dense65536", DENSE_SOURCE, None)?;
    runner.test("sample16x42", &sampled_source(21), None)?;
    runner.test("sample16x40", &sampled_source(20), None)?;
    runner.test("sample16x192", &sampled_source(96), None)?;

    println!(
        "{}",
        serde_json::to_string_pretty(&runner.rows)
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

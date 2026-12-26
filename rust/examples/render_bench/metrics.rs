use serde_json::{Number, Value, json};
use std::fs;
use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use super::daemon::exec_text;

pub const LOAD_RATIO_THRESHOLD: f64 = 0.75;

pub struct ProcMetrics {
    pub runtime_ns: u64,
    pub wait_ns: u64,
    pub utime_ticks: u64,
    pub stime_ticks: u64,
    pub peak_rss_kib: Option<u64>,
    #[allow(dead_code)]
    pub rss_kib: Option<u64>,
}

pub fn iso_timestamp() -> String {
    let dur = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or(Duration::ZERO);
    let total_secs = dur.as_secs() as i64;
    let millis = dur.subsec_millis();
    let days = total_secs.div_euclid(86_400);
    let secs_of_day = total_secs.rem_euclid(86_400);
    let hour = secs_of_day / 3_600;
    let minute = (secs_of_day % 3_600) / 60;
    let second = secs_of_day % 60;
    let (year, month, day) = civil_from_days(days);
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

// Howard Hinnant's Gregorian calendar conversion from Unix epoch days.
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    (year, m as u32, d as u32)
}

pub fn round_val(val: f64, digits: u32) -> Option<f64> {
    if !val.is_finite() {
        return None;
    }
    let p = 10_f64.powi(digits as i32);
    // Match JS Math.round (half toward +infinity).
    let r = (val * p + 0.5).floor() / p;
    Some(if r == 0.0 { 0.0 } else { r })
}

pub fn round_json(val: Option<f64>, digits: u32) -> Value {
    let Some(v) = val.and_then(|x| round_val(x, digits)) else {
        return Value::Null;
    };
    if v.fract() == 0.0 && v.abs() < 1e15 {
        if v >= 0.0 {
            return Value::Number(Number::from(v as u64));
        }
        return Value::Number(Number::from(v as i64));
    }
    Number::from_f64(v).map_or(Value::Null, Value::Number)
}

pub fn median(values: &[f64]) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(|a, b| a.total_cmp(b));
    let mid = sorted.len() / 2;
    if sorted.len() % 2 == 1 {
        Some(sorted[mid])
    } else {
        Some((sorted[mid - 1] + sorted[mid]) / 2.0)
    }
}

pub fn stats(values: &[f64], digits: u32) -> Value {
    if values.is_empty() {
        return json!({
            "median": null,
            "min": null,
            "max": null,
            "samples": [],
        });
    }
    let min = values.iter().copied().fold(f64::INFINITY, f64::min);
    let max = values.iter().copied().fold(f64::NEG_INFINITY, f64::max);
    let samples: Vec<Value> = values
        .iter()
        .map(|&v| round_json(Some(v), digits))
        .collect();
    json!({
        "median": round_json(median(values), digits),
        "min": round_json(Some(min), digits),
        "max": round_json(Some(max), digits),
        "samples": samples,
    })
}

pub fn sha256_file(path: &Path) -> Result<String, String> {
    let path_str = path
        .to_str()
        .ok_or_else(|| format!("non-UTF-8 path for sha256sum: {}", path.display()))?;
    let out = exec_text(
        Path::new("sha256sum"),
        &["--", path_str],
        None,
        None,
        Duration::from_secs(60),
    )?;
    parse_sha256_output(&out)
}

pub fn sha256_bytes(bytes: &[u8]) -> Result<String, String> {
    let mut child = Command::new("sha256sum")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("sha256sum spawn failed: {e}"))?;

    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "sha256sum stdin unavailable".to_string())?;
    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| "sha256sum stdout unavailable".to_string())?;
    let mut stderr = child
        .stderr
        .take()
        .ok_or_else(|| "sha256sum stderr unavailable".to_string())?;

    let (write_res, out_res, err_res) = thread::scope(|s| {
        let writer = s.spawn(move || {
            let res = stdin.write_all(bytes);
            drop(stdin);
            res
        });
        let reader_out = s.spawn(move || {
            let mut s = String::new();
            let res = stdout.read_to_string(&mut s).map(|_| s);
            res
        });
        let reader_err = s.spawn(move || {
            let mut s = String::new();
            let res = stderr.read_to_string(&mut s).map(|_| s);
            res
        });
        (
            writer
                .join()
                .unwrap_or_else(|_| Err(std::io::Error::other("sha256sum writer thread panicked"))),
            reader_out
                .join()
                .unwrap_or_else(|_| Err(std::io::Error::other("sha256sum stdout thread panicked"))),
            reader_err
                .join()
                .unwrap_or_else(|_| Err(std::io::Error::other("sha256sum stderr thread panicked"))),
        )
    });

    let status = child
        .wait()
        .map_err(|e| format!("sha256sum wait failed: {e}"))?;
    write_res.map_err(|e| format!("sha256sum stdin write failed: {e}"))?;
    let out = out_res.map_err(|e| format!("sha256sum stdout read failed: {e}"))?;
    let err = err_res.map_err(|e| format!("sha256sum stderr read failed: {e}"))?;

    if !status.success() {
        return Err(format!("sha256sum failed: {}", err.trim()));
    }
    parse_sha256_output(&out)
}

fn parse_sha256_output(output: &str) -> Result<String, String> {
    let token = output
        .split_whitespace()
        .next()
        .ok_or_else(|| format!("empty sha256sum output: {output:?}"))?;
    if token.len() != 64 || !token.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(format!("unexpected sha256sum digest: {token:?}"));
    }
    Ok(token.to_ascii_lowercase())
}

pub fn get_clk_tck() -> u64 {
    if let Ok(raw) = exec_text(
        Path::new("getconf"),
        &["CLK_TCK"],
        None,
        None,
        Duration::from_secs(5),
    ) && let Ok(n) = raw.parse::<u64>()
        && n > 0
    {
        return n;
    }
    100
}

pub fn get_git_info(repo_root: &Path) -> Value {
    let git = Path::new("git");
    let timeout = Duration::from_secs(5);
    let result = (|| -> Result<Value, String> {
        let commit = exec_text(git, &["rev-parse", "HEAD"], Some(repo_root), None, timeout)?;
        let short_commit = exec_text(
            git,
            &["rev-parse", "--short", "HEAD"],
            Some(repo_root),
            None,
            timeout,
        )?;
        let branch = exec_text(
            git,
            &["rev-parse", "--abbrev-ref", "HEAD"],
            Some(repo_root),
            None,
            timeout,
        )?;
        let status = exec_text(
            git,
            &["status", "--porcelain"],
            Some(repo_root),
            None,
            timeout,
        )?;
        Ok(json!({
            "commit": commit,
            "shortCommit": short_commit,
            "branch": branch,
            "dirty": !status.is_empty(),
        }))
    })();
    match result {
        Ok(v) => v,
        Err(err) => json!({
            "commit": "unknown",
            "shortCommit": "unknown",
            "branch": "unknown",
            "dirty": null,
            "error": err,
        }),
    }
}

fn read_meminfo_kib(key: &str) -> Option<u64> {
    let raw = fs::read_to_string("/proc/meminfo").ok()?;
    for line in raw.lines() {
        if let Some(rest) = line.strip_prefix(key) {
            let val = rest.split_whitespace().next()?;
            return val.parse::<u64>().ok();
        }
    }
    None
}

pub fn read_host_load(cpus: usize) -> Value {
    let mut load1 = 0.0_f64;
    let mut load5 = 0.0_f64;
    let mut load15 = 0.0_f64;
    let mut running_tasks: Option<u64> = None;
    let mut total_tasks: Option<u64> = None;

    if let Ok(raw) = fs::read_to_string("/proc/loadavg") {
        let parts: Vec<&str> = raw.split_whitespace().collect();
        if parts.len() >= 4 {
            if let Ok(v) = parts[0].parse::<f64>() {
                load1 = v;
            }
            if let Ok(v) = parts[1].parse::<f64>() {
                load5 = v;
            }
            if let Ok(v) = parts[2].parse::<f64>() {
                load15 = v;
            }
            if let Some((r, t)) = parts[3].split_once('/') {
                running_tasks = r.parse::<u64>().ok();
                total_tasks = t.parse::<u64>().ok();
            }
        }
    }

    let load_ratio1 = if cpus > 0 {
        Some(load1 / cpus as f64)
    } else {
        None
    };
    let load_ratio5 = if cpus > 0 {
        Some(load5 / cpus as f64)
    } else {
        None
    };
    let free_mem_mib = read_meminfo_kib("MemFree:")
        .map(|kib| ((kib as f64) / 1024.0).round() as u64)
        .unwrap_or(0);
    let flagged = load_ratio1.is_some_and(|r| r > LOAD_RATIO_THRESHOLD);

    json!({
        "timestamp": iso_timestamp(),
        "load1": round_json(Some(load1), 2),
        "load5": round_json(Some(load5), 2),
        "load15": round_json(Some(load15), 2),
        "loadRatio1": round_json(load_ratio1, 2),
        "loadRatio5": round_json(load_ratio5, 2),
        "runningTasks": running_tasks,
        "totalTasks": total_tasks,
        "freeMemMiB": free_mem_mib,
        "flagged": flagged,
    })
}

pub fn top_cpu_processes() -> Vec<String> {
    let Ok(out) = exec_text(
        Path::new("ps"),
        &["-eo", "pid,pcpu,comm", "--sort=-pcpu"],
        None,
        None,
        Duration::from_secs(5),
    ) else {
        return Vec::new();
    };
    out.lines()
        .skip(1)
        .take(6)
        .map(|line| line.trim().to_string())
        .filter(|line| !line.is_empty())
        .collect()
}

pub fn get_hardware_info(clk_tck: u64) -> (Value, usize) {
    let kernel = exec_text(
        Path::new("uname"),
        &["-srmo"],
        None,
        None,
        Duration::from_secs(5),
    )
    .or_else(|_| {
        fs::read_to_string("/proc/sys/kernel/osrelease")
            .map(|s| s.trim().to_string())
            .map_err(|e| e.to_string())
    })
    .unwrap_or_else(|_| "unknown".to_string());

    let mut cpu_model = String::new();
    if let Ok(cpuinfo) = fs::read_to_string("/proc/cpuinfo") {
        for line in cpuinfo.lines() {
            if let Some((k, v)) = line.split_once(':')
                && k.trim() == "model name"
                && !v.trim().is_empty()
            {
                cpu_model = v.trim().to_string();
                break;
            }
        }
    }
    if cpu_model.is_empty()
        && let Ok(lscpu) = exec_text(Path::new("lscpu"), &[], None, None, Duration::from_secs(5))
    {
        for line in lscpu.lines() {
            if let Some(rest) = line.strip_prefix("Model name:") {
                let v = rest.trim();
                if !v.is_empty() {
                    cpu_model = v.to_string();
                    break;
                }
            }
        }
    }
    if cpu_model.is_empty() {
        cpu_model = "unknown".to_string();
    }

    let cpus = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);
    let total_mem_mib = read_meminfo_kib("MemTotal:")
        .map(|kib| ((kib as f64) / 1024.0).round() as u64)
        .unwrap_or(0);
    let arch = match std::env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => "x64",
        other => other,
    };

    let info = json!({
        "platform": std::env::consts::OS,
        "arch": arch,
        "kernel": kernel,
        "cpuModel": cpu_model,
        "cpus": cpus,
        "totalMemMiB": total_mem_mib,
        "runner": "rust",
        "clkTck": clk_tck,
        "cpuTickMs": round_json(Some(1000.0 / clk_tck as f64), 3),
    });
    (info, cpus)
}

fn parse_status_kib(status_raw: &str, key: &str) -> Option<u64> {
    for line in status_raw.lines() {
        if let Some(rest) = line.strip_prefix(key) {
            let mut parts = rest.split_whitespace();
            let val = parts.next()?.parse::<u64>().ok()?;
            if parts.next() == Some("kB") {
                return Some(val);
            }
        }
    }
    None
}

// Read daemon CPU ticks, kernel peak RSS (VmHWM in KiB), and schedstat counters.
pub fn read_proc_metrics(pid: u32) -> Result<ProcMetrics, String> {
    let stat_path = format!("/proc/{pid}/stat");
    let stat_raw = fs::read_to_string(&stat_path).map_err(|e| format!("read {stat_path}: {e}"))?;
    let end_paren = stat_raw
        .rfind(')')
        .ok_or_else(|| format!("malformed /proc/{pid}/stat"))?;
    let after = stat_raw
        .get(end_paren + 2..)
        .ok_or_else(|| format!("malformed /proc/{pid}/stat"))?;
    let fields: Vec<&str> = after.split_whitespace().collect();
    if fields.len() <= 12 {
        return Err(format!("truncated /proc/{pid}/stat"));
    }
    // After comm: index 0 is state (field 3), 11 is utime (field 14), 12 is stime (field 15).
    let utime_ticks = fields[11]
        .parse::<u64>()
        .map_err(|e| format!("parse utime in /proc/{pid}/stat: {e}"))?;
    let stime_ticks = fields[12]
        .parse::<u64>()
        .map_err(|e| format!("parse stime in /proc/{pid}/stat: {e}"))?;

    let status_path = format!("/proc/{pid}/status");
    let status_raw =
        fs::read_to_string(&status_path).map_err(|e| format!("read {status_path}: {e}"))?;
    let peak_rss_kib = parse_status_kib(&status_raw, "VmHWM:");
    let rss_kib = parse_status_kib(&status_raw, "VmRSS:");

    let sched_path = format!("/proc/{pid}/schedstat");
    let sched_raw =
        fs::read_to_string(&sched_path).map_err(|e| format!("read {sched_path}: {e}"))?;
    let mut sched_fields = sched_raw.split_whitespace();
    let runtime_ns = sched_fields
        .next()
        .ok_or_else(|| format!("missing runtime_ns in {sched_path}"))?
        .parse::<u64>()
        .map_err(|e| format!("parse runtime_ns in {sched_path}: {e}"))?;
    let wait_ns = sched_fields
        .next()
        .ok_or_else(|| format!("missing wait_ns in {sched_path}"))?
        .parse::<u64>()
        .map_err(|e| format!("parse wait_ns in {sched_path}: {e}"))?;

    Ok(ProcMetrics {
        runtime_ns,
        wait_ns,
        utime_ticks,
        stime_ticks,
        peak_rss_kib,
        rss_kib,
    })
}

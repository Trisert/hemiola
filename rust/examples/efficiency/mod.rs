//! Shared helpers for the Linux efficiency, stress, and limit Rust examples.

use std::env;
use std::ffi::{OsStr, OsString};
use std::fs::{self, File};
use std::io::{BufWriter, Read, Write};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Stdio};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::Value;

#[allow(dead_code)]
pub const MAX_BUFFER_DEFAULT: usize = 16_777_216;
#[allow(dead_code)]
pub const MAX_BUFFER_STRESS: usize = 16_000_000;

/// Timing and memory metrics emitted by `spikes/efficiency/meter.c`.
#[derive(Debug, Clone, Copy)]
pub struct MeterMetrics {
    pub wall: f64,
    pub cpu: f64,
    pub max_rss_kib: u64,
}

impl MeterMetrics {
    pub fn rss_mib(self) -> f64 {
        self.max_rss_kib as f64 / 1024.0
    }
}

/// Output captured from a metered child process.
#[derive(Debug)]
pub struct RunOutput {
    pub status: ExitStatus,
    pub stdout: String,
    pub stderr: String,
}

impl RunOutput {
    pub fn metrics(&self) -> Result<MeterMetrics, String> {
        parse_meter_metrics(&self.stderr)
    }
}

/// Compiled `spikes/efficiency/meter.c` binary.
pub struct Meter {
    path: PathBuf,
}

impl Meter {
    pub fn compile(dir: &Path) -> Result<Self, String> {
        let source = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("..")
            .join("spikes")
            .join("efficiency")
            .join("meter.c");
        if !source.is_file() {
            return Err(format!("meter source not found: {}", source.display()));
        }
        let path = dir.join("meter");
        let cc = env::var_os("CC").unwrap_or_else(|| OsString::from("cc"));
        let output = Command::new(&cc)
            .arg("-O2")
            .arg(&source)
            .arg("-o")
            .arg(&path)
            .output()
            .map_err(|e| format!("failed to run {}: {e}", cc.to_string_lossy()))?;
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            return Err(format!(
                "failed to compile {}: {}",
                source.display(),
                stderr.trim()
            ));
        }
        Ok(Self { path })
    }

    pub fn run(
        &self,
        program: &OsStr,
        args: &[OsString],
        extra_env: &[(&str, &OsStr)],
        timeout: Option<Duration>,
        max_bytes: usize,
    ) -> Result<RunOutput, String> {
        let mut cmd = Command::new(&self.path);
        cmd.arg(program)
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            // Run meter and its forked hem child in their own process group so
            // timeout/overflow cleanup can terminate both without leaving orphans.
            .process_group(0);
        for &(key, val) in extra_env {
            cmd.env(key, val);
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("failed to spawn meter {}: {e}", self.path.display()))?;
        let pid = child.id();

        let stdout_pipe = child
            .stdout
            .take()
            .ok_or_else(|| "failed to capture stdout".to_string())?;
        let stderr_pipe = child
            .stderr
            .take()
            .ok_or_else(|| "failed to capture stderr".to_string())?;

        let overflowed = Arc::new(AtomicBool::new(false));
        let out_flag = Arc::clone(&overflowed);
        let err_flag = Arc::clone(&overflowed);

        let out_thread = thread::spawn(move || read_bounded(stdout_pipe, max_bytes, &out_flag));
        let err_thread = thread::spawn(move || read_bounded(stderr_pipe, max_bytes, &err_flag));

        let deadline = timeout.map(|d| Instant::now() + d);
        let mut timed_out = false;
        let status = loop {
            match child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => {
                    if overflowed.load(Ordering::Acquire) {
                        kill_process_group(pid);
                        let _ = child.wait();
                        let _ = out_thread.join();
                        let _ = err_thread.join();
                        return Err(format!("child output exceeded {max_bytes} bytes"));
                    }
                    if let Some(limit) = deadline
                        && Instant::now() >= limit
                    {
                        timed_out = true;
                        kill_process_group(pid);
                        break child
                            .wait()
                            .map_err(|e| format!("wait after timeout failed: {e}"))?;
                    }
                    thread::sleep(Duration::from_millis(20));
                }
                Err(e) => {
                    kill_process_group(pid);
                    let _ = child.wait();
                    let _ = out_thread.join();
                    let _ = err_thread.join();
                    return Err(format!("failed waiting for child: {e}"));
                }
            }
        };

        let stdout_bytes = out_thread
            .join()
            .map_err(|_| "stdout reader thread panicked".to_string())?
            .map_err(|e| format!("failed reading stdout: {e}"))?;
        let stderr_bytes = err_thread
            .join()
            .map_err(|_| "stderr reader thread panicked".to_string())?
            .map_err(|e| format!("failed reading stderr: {e}"))?;

        if overflowed.load(Ordering::Acquire) {
            return Err(format!("child output exceeded {max_bytes} bytes"));
        }
        if timed_out {
            let secs = timeout.map(|d| d.as_secs_f64()).unwrap_or(0.0);
            return Err(format!("process timed out after {secs:.1}s"));
        }

        Ok(RunOutput {
            status,
            stdout: String::from_utf8_lossy(&stdout_bytes).into_owned(),
            stderr: String::from_utf8_lossy(&stderr_bytes).into_owned(),
        })
    }
}

fn read_bounded<R: Read>(
    mut reader: R,
    max_bytes: usize,
    overflowed: &AtomicBool,
) -> std::io::Result<Vec<u8>> {
    let mut buf = Vec::new();
    let mut chunk = [0u8; 8192];
    loop {
        let n = reader.read(&mut chunk)?;
        if n == 0 {
            break;
        }
        if buf.len().saturating_add(n) > max_bytes {
            overflowed.store(true, Ordering::Release);
            break;
        }
        buf.extend_from_slice(&chunk[..n]);
    }
    Ok(buf)
}

fn kill_process_group(pid: u32) {
    let pgid = format!("-{pid}");
    let _ = Command::new("kill")
        .args(["-KILL", "--", &pgid])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

pub fn parse_meter_metrics(stderr: &str) -> Result<MeterMetrics, String> {
    let line = stderr
        .trim()
        .lines()
        .next_back()
        .ok_or_else(|| "missing meter metrics line on stderr".to_string())?;
    let mut parts = line.split_whitespace();
    let wall = parts
        .next()
        .ok_or_else(|| format!("missing wall time in meter line: {line:?}"))?
        .parse::<f64>()
        .map_err(|e| format!("invalid wall time in meter line {line:?}: {e}"))?;
    let cpu = parts
        .next()
        .ok_or_else(|| format!("missing cpu time in meter line: {line:?}"))?
        .parse::<f64>()
        .map_err(|e| format!("invalid cpu time in meter line {line:?}: {e}"))?;
    let max_rss_kib = parts
        .next()
        .ok_or_else(|| format!("missing maxrss in meter line: {line:?}"))?
        .parse::<u64>()
        .map_err(|e| format!("invalid maxrss in meter line {line:?}: {e}"))?;
    if !wall.is_finite() || !cpu.is_finite() {
        return Err(format!("non-finite meter metrics in line: {line:?}"));
    }
    Ok(MeterMetrics {
        wall,
        cpu,
        max_rss_kib,
    })
}

/// Unique temporary directory removed on drop.
#[allow(dead_code)]
pub struct TempDir {
    path: PathBuf,
}

#[allow(dead_code)]
impl TempDir {
    pub fn new(prefix: &str) -> Result<Self, String> {
        let base = env::temp_dir();
        let pid = std::process::id();
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        for attempt in 0..1024u32 {
            let candidate = base.join(format!("{prefix}{pid}-{nanos}-{attempt}"));
            match fs::create_dir(&candidate) {
                Ok(()) => return Ok(Self { path: candidate }),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => {
                    return Err(format!(
                        "failed to create temp dir {}: {e}",
                        candidate.display()
                    ));
                }
            }
        }
        Err(format!(
            "failed to allocate unique temp dir under {}",
            base.display()
        ))
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

/// Compute lowercase SHA-256 hex digest using Linux `sha256sum`.
#[allow(dead_code)]
pub fn sha256_file(path: &Path) -> Result<String, String> {
    let output = Command::new("sha256sum")
        .arg("--")
        .arg(path)
        .output()
        .map_err(|e| format!("failed to run sha256sum on {}: {e}", path.display()))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "sha256sum failed for {}: {}",
            path.display(),
            stderr.trim()
        ));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    let line = stdout.trim_start();
    let line = line.strip_prefix('\\').unwrap_or(line);
    let digest = line
        .split_whitespace()
        .next()
        .ok_or_else(|| format!("unexpected sha256sum output for {}", path.display()))?
        .to_ascii_lowercase();
    if digest.len() != 64 || !digest.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(format!(
            "invalid sha256sum digest for {}: {digest:?}",
            path.display()
        ));
    }
    Ok(digest)
}

#[allow(dead_code)]
pub fn resolve_path(path: &Path) -> Result<PathBuf, String> {
    if path.is_absolute() {
        Ok(path.to_path_buf())
    } else {
        Ok(env::current_dir()
            .map_err(|e| format!("failed to read current directory: {e}"))?
            .join(path))
    }
}

pub fn parse_json(text: &str, context: &str) -> Result<Value, String> {
    serde_json::from_str(text).map_err(|e| format!("invalid JSON from {context}: {e}"))
}

#[allow(dead_code)]
pub fn write_json_pretty_atomic(path: &Path, value: &Value) -> Result<(), String> {
    let mut bytes = serde_json::to_vec_pretty(value)
        .map_err(|e| format!("failed to serialize {}: {e}", path.display()))?;
    bytes.push(b'\n');
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, &bytes).map_err(|e| format!("failed to write {}: {e}", tmp.display()))?;
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!(
            "failed to rename {} to {}: {e}",
            tmp.display(),
            path.display()
        )
    })
}

/// Write a PCM16 mono WAV matching `Math.round(fn(i) * 32767)` sample rounding.
#[allow(dead_code)]
pub fn write_mono_wav(
    path: &Path,
    sample_rate: u32,
    frames: usize,
    sample_fn: impl Fn(usize) -> f64,
) -> Result<(), String> {
    let data_bytes = u32::try_from(frames)
        .ok()
        .and_then(|f| f.checked_mul(2))
        .ok_or_else(|| "WAV frame count exceeds u32 RIFF size limit".to_string())?;
    let riff_size = data_bytes
        .checked_add(36)
        .ok_or_else(|| "WAV file size exceeds u32 RIFF size limit".to_string())?;
    let byte_rate = sample_rate
        .checked_mul(2)
        .ok_or_else(|| "WAV byte rate overflow".to_string())?;

    let file =
        File::create(path).map_err(|e| format!("failed to create {}: {e}", path.display()))?;
    let mut w = BufWriter::with_capacity(64 * 1024, file);
    let write_err = |e: std::io::Error| format!("failed to write {}: {e}", path.display());

    w.write_all(b"RIFF").map_err(write_err)?;
    w.write_all(&riff_size.to_le_bytes()).map_err(write_err)?;
    w.write_all(b"WAVEfmt ").map_err(write_err)?;
    w.write_all(&16u32.to_le_bytes()).map_err(write_err)?;
    w.write_all(&1u16.to_le_bytes()).map_err(write_err)?;
    w.write_all(&1u16.to_le_bytes()).map_err(write_err)?;
    w.write_all(&sample_rate.to_le_bytes()).map_err(write_err)?;
    w.write_all(&byte_rate.to_le_bytes()).map_err(write_err)?;
    w.write_all(&2u16.to_le_bytes()).map_err(write_err)?;
    w.write_all(&16u16.to_le_bytes()).map_err(write_err)?;
    w.write_all(b"data").map_err(write_err)?;
    w.write_all(&data_bytes.to_le_bytes()).map_err(write_err)?;

    for i in 0..frames {
        let scaled = (sample_fn(i) * 32767.0 + 0.5).floor();
        if !scaled.is_finite() || !(f64::from(i16::MIN)..=f64::from(i16::MAX)).contains(&scaled) {
            return Err(format!(
                "PCM16 sample out of range at frame {i} for {}: {scaled}",
                path.display()
            ));
        }
        w.write_all(&(scaled as i16).to_le_bytes())
            .map_err(write_err)?;
    }
    w.flush().map_err(write_err)?;
    Ok(())
}

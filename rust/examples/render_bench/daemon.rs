use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::fs;
use std::io::{self, Read, Write};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicI32, Ordering};
use std::thread;
use std::time::{Duration, Instant};

static INTERRUPTED_SIG: AtomicI32 = AtomicI32::new(0);

extern "C" fn handle_signal(sig: i32) {
    INTERRUPTED_SIG.store(sig, Ordering::SeqCst);
}

unsafe extern "C" {
    fn signal(signum: i32, handler: extern "C" fn(i32)) -> usize;
}

const SIGINT: i32 = 2;
const SIGTERM: i32 = 15;

pub fn install_signal_handlers() {
    unsafe {
        signal(SIGINT, handle_signal);
        signal(SIGTERM, handle_signal);
    }
}

pub fn interrupted_signal() -> Option<i32> {
    let sig = INTERRUPTED_SIG.load(Ordering::SeqCst);
    if sig != 0 { Some(sig) } else { None }
}

pub fn exit_code_for_signal(sig: i32) -> i32 {
    if sig == SIGINT { 130 } else { 143 }
}

pub fn exec_text(
    bin: &Path,
    args: &[&str],
    cwd: Option<&Path>,
    env: Option<&BTreeMap<String, String>>,
    timeout: Duration,
) -> Result<String, String> {
    let mut cmd = Command::new(bin);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    if let Some(vars) = env {
        cmd.env_clear().envs(vars);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("{} {} failed: {e}", bin.display(), args.join(" ")))?;

    let stdout_handle = child.stdout.take().map(|mut pipe| {
        thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            buf
        })
    });
    let stderr_handle = child.stderr.take().map(|mut pipe| {
        thread::spawn(move || {
            let mut buf = Vec::new();
            let _ = pipe.read_to_end(&mut buf);
            buf
        })
    });

    let deadline = Instant::now() + timeout;
    let status = loop {
        match child.try_wait() {
            Ok(Some(st)) => break st,
            Ok(None) => {
                if Instant::now() >= deadline {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!(
                        "{} {} timed out after {} ms",
                        bin.display(),
                        args.join(" "),
                        timeout.as_millis()
                    ));
                }
                thread::sleep(Duration::from_millis(10));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!(
                    "{} {} wait failed: {e}",
                    bin.display(),
                    args.join(" ")
                ));
            }
        }
    };

    let stdout = stdout_handle
        .and_then(|h| h.join().ok())
        .map(|b| String::from_utf8_lossy(&b).into_owned())
        .unwrap_or_default();
    let stderr = stderr_handle
        .and_then(|h| h.join().ok())
        .map(|b| String::from_utf8_lossy(&b).into_owned())
        .unwrap_or_default();

    if !status.success() {
        let mut parts = Vec::new();
        if !stderr.trim().is_empty() {
            parts.push(stderr.trim());
        }
        if !stdout.trim().is_empty() {
            parts.push(stdout.trim());
        }
        let code_desc = match status.code() {
            Some(c) => format!("exited {c}"),
            None => "terminated by signal".to_string(),
        };
        let suffix = if parts.is_empty() {
            String::new()
        } else {
            format!("\n{}", parts.join("\n"))
        };
        return Err(format!(
            "{} {} {code_desc}{suffix}",
            bin.display(),
            args.join(" ")
        ));
    }

    Ok(stdout.trim().to_string())
}

pub fn rpc_call(
    sock_path: &Path,
    method: &str,
    params: Value,
    timeout: Duration,
) -> Result<Value, String> {
    let mut stream = UnixStream::connect(sock_path)
        .map_err(|e| format!("RPC connect {} failed: {e}", sock_path.display()))?;
    stream
        .set_write_timeout(Some(Duration::from_secs(30)))
        .map_err(|e| format!("set_write_timeout failed: {e}"))?;
    stream
        .set_read_timeout(Some(Duration::from_millis(250)))
        .map_err(|e| format!("set_read_timeout failed: {e}"))?;

    let req = json!({
        "id": 1,
        "method": method,
        "params": params,
    });
    let mut payload =
        serde_json::to_vec(&req).map_err(|e| format!("serialize RPC request failed: {e}"))?;
    payload.push(b'\n');
    stream
        .write_all(&payload)
        .map_err(|e| format!("RPC write ({method}) failed: {e}"))?;
    stream
        .flush()
        .map_err(|e| format!("RPC flush ({method}) failed: {e}"))?;

    let deadline = Instant::now() + timeout;
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 4096];
    loop {
        if let Some(sig) = interrupted_signal() {
            return Err(format!("interrupted by signal {sig}"));
        }
        match stream.read(&mut chunk) {
            Ok(0) => break,
            Ok(n) => {
                if let Some(pos) = chunk[..n].iter().position(|&b| b == b'\n') {
                    buf.extend_from_slice(&chunk[..pos]);
                    break;
                }
                buf.extend_from_slice(&chunk[..n]);
            }
            Err(e)
                if matches!(
                    e.kind(),
                    io::ErrorKind::WouldBlock
                        | io::ErrorKind::TimedOut
                        | io::ErrorKind::Interrupted
                ) =>
            {
                if Instant::now() >= deadline {
                    return Err(format!("RPC timeout ({method})"));
                }
            }
            Err(e) => return Err(format!("RPC read ({method}) failed: {e}")),
        }
    }

    let line = String::from_utf8_lossy(&buf);
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return Err(format!("RPC {method} closed without response"));
    }
    let msg: Value = serde_json::from_str(trimmed).map_err(|_| {
        let preview: String = trimmed.chars().take(200).collect();
        format!("Invalid JSON from daemon: {preview}")
    })?;
    if msg.get("ok").and_then(Value::as_bool) != Some(true) {
        let err_val = msg.get("error").cloned().unwrap_or(Value::Null);
        return Err(format!("RPC {method} failed: {err_val}"));
    }
    Ok(msg.get("result").cloned().unwrap_or(Value::Null))
}

fn wait_for_exit(pid: u32, timeout: Duration) -> bool {
    let proc_dir = PathBuf::from(format!("/proc/{pid}"));
    let deadline = Instant::now() + timeout;
    while Instant::now() < deadline {
        if !proc_dir.exists() {
            return true;
        }
        thread::sleep(Duration::from_millis(25));
    }
    !proc_dir.exists()
}

pub struct DaemonController<'a> {
    hem_bin: &'a Path,
    hem_root: &'a Path,
    env: &'a BTreeMap<String, String>,
    pid_path: PathBuf,
    sock_path: &'a Path,
    owned_pid: Option<u32>,
}

impl<'a> DaemonController<'a> {
    pub fn new(
        hem_bin: &'a Path,
        hem_root: &'a Path,
        env: &'a BTreeMap<String, String>,
        sock_path: &'a Path,
    ) -> Self {
        let pid_path = PathBuf::from(format!("{}.pid", sock_path.display()));
        Self {
            hem_bin,
            hem_root,
            env,
            pid_path,
            sock_path,
            owned_pid: None,
        }
    }

    pub fn start(&mut self) -> Result<u32, String> {
        let raw = exec_text(
            self.hem_bin,
            &["daemon", "start"],
            Some(self.hem_root),
            Some(self.env),
            Duration::from_secs(60),
        )?;
        let out: Value = serde_json::from_str(&raw)
            .map_err(|e| format!("invalid daemon start JSON: {e}: {raw}"))?;
        let started = out.get("started").and_then(Value::as_bool).unwrap_or(false);
        if !started {
            return Err(format!(
                "Expected fresh daemon on {}, got {out}",
                self.sock_path.display()
            ));
        }
        let pid = match out.get("pid").and_then(Value::as_u64) {
            Some(p) if p > 0 && p <= u32::MAX as u64 => p as u32,
            _ => {
                let txt = fs::read_to_string(&self.pid_path)
                    .map_err(|e| format!("read {}: {e}", self.pid_path.display()))?;
                let p = txt
                    .trim()
                    .parse::<u32>()
                    .map_err(|_| format!("Invalid daemon PID: {}", txt.trim()))?;
                if p == 0 {
                    return Err("Invalid daemon PID: 0".to_string());
                }
                p
            }
        };
        self.owned_pid = Some(pid);
        Ok(pid)
    }

    pub fn stop(&mut self) -> Result<(), String> {
        let Some(pid) = self.owned_pid.take() else {
            return Ok(());
        };
        let current = fs::read_to_string(&self.pid_path)
            .map_err(|e| format!("cannot verify daemon {pid}: {e}"))?;
        if current.trim().parse::<u32>() != Ok(pid) {
            return Err(format!(
                "daemon ownership changed on {}",
                self.sock_path.display()
            ));
        }
        exec_text(
            self.hem_bin,
            &["daemon", "stop"],
            Some(self.hem_root),
            Some(self.env),
            Duration::from_secs(10),
        )?;
        if !wait_for_exit(pid, Duration::from_secs(5)) {
            return Err(format!("daemon {pid} still present after stop"));
        }
        Ok(())
    }

    pub fn get_pid(&self) -> Option<u32> {
        self.owned_pid
    }
}

impl Drop for DaemonController<'_> {
    fn drop(&mut self) {
        if let Err(e) = self.stop() {
            eprintln!("benchmark cleanup: {e}");
        }
    }
}

// Issue #7 benchmark: cold and warm serial runs for synth, sampler, and bus workloads.
// Generates synthetic PCM16 WAVs only; isolates TMPDIR, socket, and sample root.
mod render_bench;

use render_bench::daemon::{
    DaemonController, exec_text, exit_code_for_signal, install_signal_handlers, interrupted_signal,
    rpc_call,
};
use render_bench::metrics::{
    LOAD_RATIO_THRESHOLD, get_clk_tck, get_git_info, get_hardware_info, iso_timestamp,
    read_host_load, read_proc_metrics, round_json, round_val, sha256_file, stats,
    top_cpu_processes,
};
use render_bench::wav::{SAMPLE_RATE, WavMeta, generate_synthetic_samples, inspect_wav};
use render_bench::workloads::{Workload, make_workloads};
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::env;
use std::fs;
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const MAX_UNIX_SOCK_BYTES: usize = 100;
const RPC_TIMEOUT: Duration = Duration::from_secs(120);

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .map(Path::to_path_buf)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn resolve_path(p: &Path) -> Result<PathBuf, String> {
    if p.is_absolute() {
        return Ok(p.to_path_buf());
    }
    let cwd = env::current_dir().map_err(|e| format!("current_dir: {e}"))?;
    Ok(cwd.join(p))
}

fn parse_u32_env(name: &str, fallback: u32, min: u32, max: u32) -> Result<u32, String> {
    let raw = match env::var(name) {
        Ok(v) if !v.is_empty() => v,
        _ => return Ok(fallback),
    };
    if !raw.bytes().all(|b| b.is_ascii_digit()) {
        return Err(format!(
            "{name} must be an integer in [{min}, {max}], got {raw:?}"
        ));
    }
    let n = raw
        .parse::<u32>()
        .map_err(|_| format!("{name} must be in [{min}, {max}], got {raw}"))?;
    if n < min || n > max {
        return Err(format!("{name} must be in [{min}, {max}], got {raw}"));
    }
    Ok(n)
}

fn make_temp_dir(base: &Path) -> Result<PathBuf, String> {
    fs::create_dir_all(base).map_err(|e| format!("create {}: {e}", base.display()))?;
    let pid = std::process::id();
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or(Duration::ZERO)
        .as_nanos();
    for attempt in 0..64u32 {
        let candidate = base.join(format!("hem7-{pid}-{nanos:x}-{attempt}"));
        match fs::create_dir(&candidate) {
            Ok(()) => return Ok(candidate),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("create temp dir {}: {e}", candidate.display())),
        }
    }
    Err(format!(
        "failed to create unique temp dir in {}",
        base.display()
    ))
}

struct TempDirGuard(PathBuf);

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

struct TimedRpc {
    result: Value,
    wall_ms: f64,
    main_cpu_ms: f64,
    run_queue_ms: f64,
    cpu_user_ms: f64,
    cpu_sys_ms: f64,
    cpu_total_ms: f64,
    peak_rss_kib: Option<u64>,
}

fn timed_rpc(
    sock_path: &Path,
    pid: u32,
    clk_tck: u64,
    method: &str,
    params: Value,
) -> Result<TimedRpc, String> {
    let before = read_proc_metrics(pid)?;
    let t0 = Instant::now();
    let result = rpc_call(sock_path, method, params, RPC_TIMEOUT)?;
    let wall_ms = t0.elapsed().as_secs_f64() * 1_000.0;
    let after = read_proc_metrics(pid)?;
    let tick_ms = 1_000.0 / clk_tck as f64;
    let utime_delta = after.utime_ticks.saturating_sub(before.utime_ticks);
    let stime_delta = after.stime_ticks.saturating_sub(before.stime_ticks);
    Ok(TimedRpc {
        result,
        wall_ms,
        main_cpu_ms: after.runtime_ns.saturating_sub(before.runtime_ns) as f64 / 1e6,
        run_queue_ms: after.wait_ns.saturating_sub(before.wait_ns) as f64 / 1e6,
        cpu_user_ms: utime_delta as f64 * tick_ms,
        cpu_sys_ms: stime_delta as f64 * tick_ms,
        cpu_total_ms: (utime_delta + stime_delta) as f64 * tick_ms,
        peak_rss_kib: after.peak_rss_kib,
    })
}

struct Trial {
    main_cpu_ms: f64,
    run_queue_ms: f64,
    wall_ms: f64,
    compile_ms: f64,
    engine_render_ms: f64,
    cpu_user_ms: f64,
    cpu_sys_ms: f64,
    cpu_total_ms: f64,
    peak_rss_kib: Option<u64>,
    cached: bool,
    premaster_reused: bool,
    events: Option<Value>,
    sample_cache: Value,
    pcm_sha256: String,
}

fn opt_u64_stats(values: &[Option<u64>]) -> Value {
    if values.iter().all(Option::is_some) {
        let nums: Vec<f64> = values.iter().filter_map(|v| v.map(|x| x as f64)).collect();
        return stats(&nums, 0);
    }
    let samples: Vec<Value> = values
        .iter()
        .map(|v| v.map_or(Value::Null, |x| json!(x)))
        .collect();
    json!({
        "median": null,
        "min": null,
        "max": null,
        "samples": samples,
    })
}

fn summarize_trials(trials: &[Trial], wav_meta: &WavMeta) -> Map<String, Value> {
    let mut checksums = Vec::new();
    for t in trials {
        if !checksums.contains(&t.pcm_sha256) {
            checksums.push(t.pcm_sha256.clone());
        }
    }
    let pcm_sha256 = if checksums.len() == 1 {
        Value::String(checksums[0].clone())
    } else {
        json!(checksums)
    };
    let deterministic = checksums.len() == 1;

    let wall: Vec<f64> = trials.iter().map(|t| t.wall_ms).collect();
    let main_cpu: Vec<f64> = trials.iter().map(|t| t.main_cpu_ms).collect();
    let run_queue: Vec<f64> = trials.iter().map(|t| t.run_queue_ms).collect();
    let compile: Vec<f64> = trials.iter().map(|t| t.compile_ms).collect();
    let engine_render: Vec<f64> = trials.iter().map(|t| t.engine_render_ms).collect();
    let cpu_user: Vec<f64> = trials.iter().map(|t| t.cpu_user_ms).collect();
    let cpu_sys: Vec<f64> = trials.iter().map(|t| t.cpu_sys_ms).collect();
    let cpu_total: Vec<f64> = trials.iter().map(|t| t.cpu_total_ms).collect();
    let peak_rss: Vec<Option<u64>> = trials.iter().map(|t| t.peak_rss_kib).collect();

    let mut map = Map::new();
    map.insert("runs".into(), json!(trials.len()));
    map.insert("frames".into(), json!(wav_meta.frames));
    map.insert(
        "durationSec".into(),
        round_json(
            Some(wav_meta.frames as f64 / wav_meta.sample_rate as f64),
            3,
        ),
    );
    map.insert("channels".into(), json!(wav_meta.channels));
    map.insert("sampleRate".into(), json!(wav_meta.sample_rate));
    map.insert("wavBytes".into(), json!(wav_meta.wav_bytes));
    map.insert(
        "events".into(),
        trials
            .first()
            .and_then(|t| t.events.clone())
            .unwrap_or(Value::Null),
    );
    map.insert("pcmSha256".into(), pcm_sha256);
    map.insert("deterministic".into(), json!(deterministic));
    map.insert("wallMs".into(), stats(&wall, 3));
    map.insert("mainCpuMs".into(), stats(&main_cpu, 3));
    map.insert("runQueueMs".into(), stats(&run_queue, 3));
    map.insert("compileMs".into(), stats(&compile, 3));
    map.insert("engineRenderMs".into(), stats(&engine_render, 3));
    map.insert("cpuUserMs".into(), stats(&cpu_user, 3));
    map.insert("cpuSysMs".into(), stats(&cpu_sys, 3));
    map.insert("cpuTotalMs".into(), stats(&cpu_total, 3));
    map.insert("peakRssKiB".into(), opt_u64_stats(&peak_rss));
    map.insert("cachedAll".into(), json!(trials.iter().all(|t| t.cached)));
    map.insert("cachedAny".into(), json!(trials.iter().any(|t| t.cached)));
    map.insert(
        "premasterReusedAll".into(),
        json!(trials.iter().all(|t| t.premaster_reused)),
    );
    map.insert(
        "lastSampleCache".into(),
        trials
            .last()
            .map(|t| t.sample_cache.clone())
            .unwrap_or(Value::Null),
    );
    map
}

struct RunCtx<'a> {
    hem_bin: &'a Path,
    hem_root: &'a Path,
    env: &'a BTreeMap<String, String>,
    sock_path: &'a Path,
    out_dir: &'a Path,
    script_dir: &'a Path,
    runs: u32,
    clk_tck: u64,
    cpus: usize,
}

fn run_workload(wl: &Workload, ctx: &RunCtx<'_>) -> Result<Value, String> {
    if let Some(sig) = interrupted_signal() {
        return Err(format!("interrupted by signal {sig}"));
    }
    let load_before = read_host_load(ctx.cpus);
    let session_name = format!("bench_{}", wl.name);
    let wav_path = ctx.out_dir.join(format!("{}.wav", wl.name));
    let wav_path_str = wav_path
        .to_str()
        .ok_or_else(|| format!("non-UTF-8 wav path: {}", wav_path.display()))?;
    let script_path = ctx.script_dir.join(format!("{}.js", wl.name));
    let script_path_str = script_path
        .to_str()
        .ok_or_else(|| format!("non-UTF-8 script path: {}", script_path.display()))?;
    fs::write(&script_path, &wl.src_a)
        .map_err(|e| format!("write {}: {e}", script_path.display()))?;

    // Strict pre-validation (separate from render timing).
    let check_raw = exec_text(
        ctx.hem_bin,
        &["check", script_path_str, "--strict"],
        Some(ctx.hem_root),
        Some(ctx.env),
        Duration::from_secs(60),
    )?;
    let check: Value = serde_json::from_str(&check_raw)
        .map_err(|e| format!("invalid check JSON for {}: {e}", wl.name))?;
    if check.get("ok").and_then(Value::as_bool) != Some(true) {
        return Err(format!("{} failed strict check: {check}", wl.name));
    }

    let mut daemon = DaemonController::new(ctx.hem_bin, ctx.hem_root, ctx.env, ctx.sock_path);
    let mut cold_trials = Vec::with_capacity(ctx.runs as usize);
    let mut warm_pcm_trials = Vec::with_capacity(ctx.runs as usize);
    let mut warm_premaster_trials = Vec::with_capacity(ctx.runs as usize);
    let mut premaster_checksums: BTreeMap<&'static str, BTreeSet<String>> = BTreeMap::new();
    let mut last_wav_meta: Option<WavMeta> = None;

    // Cold runs: fresh daemon per trial so sample, decoded, premaster, and PCM caches start empty.
    for i in 0..ctx.runs {
        if let Some(sig) = interrupted_signal() {
            return Err(format!("interrupted by signal {sig}"));
        }
        let pid = daemon.start()?;
        let script_call = timed_rpc(
            ctx.sock_path,
            pid,
            ctx.clk_tck,
            "session.script",
            json!({ "name": session_name, "source": wl.src_a }),
        )?;
        let render_call = timed_rpc(
            ctx.sock_path,
            pid,
            ctx.clk_tck,
            "session.render",
            json!({ "name": session_name, "out": wav_path_str }),
        )?;
        let r = &render_call.result;
        if r.get("cached").and_then(Value::as_bool) != Some(false) {
            return Err(format!(
                "{} cold run {i} unexpectedly hit PCM cache",
                wl.name
            ));
        }
        if r.get("premasterReused").and_then(Value::as_bool) != Some(false) {
            return Err(format!(
                "{} cold run {i} unexpectedly reused premaster",
                wl.name
            ));
        }
        let peak = r.get("peak").and_then(Value::as_f64).unwrap_or(0.0);
        if !(peak > 0.0) {
            return Err(format!("{} cold run {i} produced silent audio", wl.name));
        }
        let wav_meta = inspect_wav(&wav_path)?;
        cold_trials.push(Trial {
            main_cpu_ms: render_call.main_cpu_ms,
            run_queue_ms: render_call.run_queue_ms,
            wall_ms: render_call.wall_ms,
            compile_ms: script_call.wall_ms,
            engine_render_ms: r
                .get("renderMs")
                .and_then(Value::as_f64)
                .unwrap_or(f64::NAN),
            cpu_user_ms: render_call.cpu_user_ms,
            cpu_sys_ms: render_call.cpu_sys_ms,
            cpu_total_ms: render_call.cpu_total_ms,
            peak_rss_kib: render_call.peak_rss_kib,
            cached: false,
            premaster_reused: false,
            events: r.get("events").cloned(),
            sample_cache: r.get("sampleCache").cloned().unwrap_or(Value::Null),
            pcm_sha256: wav_meta.pcm_sha256.clone(),
        });
        last_wav_meta = Some(wav_meta);

        // Keep the final cold daemon alive to measure warm runs on the populated cache.
        if i + 1 < ctx.runs {
            daemon.stop()?;
        }
    }

    let warm_pid = daemon
        .get_pid()
        .ok_or_else(|| format!("{} missing warm daemon PID", wl.name))?;

    // Warm PCM-cache runs: identical render on the same live daemon.
    for i in 0..ctx.runs {
        if let Some(sig) = interrupted_signal() {
            return Err(format!("interrupted by signal {sig}"));
        }
        let render_call = timed_rpc(
            ctx.sock_path,
            warm_pid,
            ctx.clk_tck,
            "session.render",
            json!({ "name": session_name, "out": wav_path_str }),
        )?;
        let r = &render_call.result;
        if r.get("cached").and_then(Value::as_bool) != Some(true) {
            return Err(format!(
                "{} warm_pcm run {i} did not hit PCM cache",
                wl.name
            ));
        }
        let wav_meta = inspect_wav(&wav_path)?;
        warm_pcm_trials.push(Trial {
            main_cpu_ms: render_call.main_cpu_ms,
            run_queue_ms: render_call.run_queue_ms,
            wall_ms: render_call.wall_ms,
            compile_ms: 0.0,
            engine_render_ms: r
                .get("renderMs")
                .and_then(Value::as_f64)
                .unwrap_or(f64::NAN),
            cpu_user_ms: render_call.cpu_user_ms,
            cpu_sys_ms: render_call.cpu_sys_ms,
            cpu_total_ms: render_call.cpu_total_ms,
            peak_rss_kib: render_call.peak_rss_kib,
            cached: true,
            premaster_reused: r
                .get("premasterReused")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            events: r.get("events").cloned(),
            sample_cache: r.get("sampleCache").cloned().unwrap_or(Value::Null),
            pcm_sha256: wav_meta.pcm_sha256,
        });
    }

    // Warm premaster runs: alternate static master.gainDb (-0.2 / -0.1) so final PCM cache misses
    // and Blood reuses the stereo pre-master buffer.
    for i in 0..ctx.runs {
        if let Some(sig) = interrupted_signal() {
            return Err(format!("interrupted by signal {sig}"));
        }
        let (variant, src) = if i % 2 == 0 {
            ("-0.2", wl.src_b.as_str())
        } else {
            ("-0.1", wl.src_a.as_str())
        };
        let script_call = timed_rpc(
            ctx.sock_path,
            warm_pid,
            ctx.clk_tck,
            "session.script",
            json!({ "name": session_name, "source": src }),
        )?;
        let render_call = timed_rpc(
            ctx.sock_path,
            warm_pid,
            ctx.clk_tck,
            "session.render",
            json!({ "name": session_name, "out": wav_path_str }),
        )?;
        let r = &render_call.result;
        if r.get("cached").and_then(Value::as_bool) != Some(false) {
            return Err(format!(
                "{} warm_premaster run {i} unexpectedly hit PCM cache",
                wl.name
            ));
        }
        if r.get("premasterReused").and_then(Value::as_bool) != Some(true) {
            return Err(format!(
                "{} warm_premaster run {i} did not reuse premaster",
                wl.name
            ));
        }
        let wav_meta = inspect_wav(&wav_path)?;
        premaster_checksums
            .entry(variant)
            .or_default()
            .insert(wav_meta.pcm_sha256.clone());
        warm_premaster_trials.push(Trial {
            main_cpu_ms: render_call.main_cpu_ms,
            run_queue_ms: render_call.run_queue_ms,
            wall_ms: render_call.wall_ms,
            compile_ms: script_call.wall_ms,
            engine_render_ms: r
                .get("renderMs")
                .and_then(Value::as_f64)
                .unwrap_or(f64::NAN),
            cpu_user_ms: render_call.cpu_user_ms,
            cpu_sys_ms: render_call.cpu_sys_ms,
            cpu_total_ms: render_call.cpu_total_ms,
            peak_rss_kib: render_call.peak_rss_kib,
            cached: false,
            premaster_reused: true,
            events: r.get("events").cloned(),
            sample_cache: r.get("sampleCache").cloned().unwrap_or(Value::Null),
            pcm_sha256: wav_meta.pcm_sha256,
        });
    }

    daemon.stop()?;
    drop(daemon);

    let last_wav_meta =
        last_wav_meta.ok_or_else(|| format!("{} produced no WAV metadata", wl.name))?;
    let load_after = read_host_load(ctx.cpus);
    let cold = summarize_trials(&cold_trials, &last_wav_meta);
    let warm_pcm = summarize_trials(&warm_pcm_trials, &last_wav_meta);
    let mut warm_premaster = summarize_trials(&warm_premaster_trials, &last_wav_meta);
    let premaster_deterministic = premaster_checksums.values().all(|s| s.len() == 1);
    warm_premaster.insert("deterministic".into(), json!(premaster_deterministic));
    let mut by_gain = Map::new();
    for (k, set) in premaster_checksums {
        by_gain.insert(k.to_string(), json!(set.into_iter().collect::<Vec<_>>()));
    }
    warm_premaster.insert("pcmSha256ByGain".into(), Value::Object(by_gain));

    let cold_det = cold.get("deterministic").and_then(Value::as_bool) == Some(true);
    let warm_det = warm_pcm.get("deterministic").and_then(Value::as_bool) == Some(true);
    let pcm_matches_cold =
        cold_det && warm_det && cold.get("pcmSha256") == warm_pcm.get("pcmSha256");
    if !pcm_matches_cold {
        return Err(format!(
            "{} PCM checksum mismatch between cold and warm_pcm",
            wl.name
        ));
    }
    if !premaster_deterministic {
        return Err(format!(
            "{} warm_premaster PCM checksum was non-deterministic",
            wl.name
        ));
    }

    let flagged_before = load_before.get("flagged").and_then(Value::as_bool) == Some(true);
    let flagged_after = load_after.get("flagged").and_then(Value::as_bool) == Some(true);

    Ok(json!({
        "name": wl.name,
        "description": wl.description,
        "capabilities": check.get("capabilities").cloned().unwrap_or(Value::Null),
        "pcmMatchesCold": pcm_matches_cold,
        "hostLoad": {
            "before": load_before,
            "after": load_after,
            "concurrentLoadFlagged": flagged_before || flagged_after,
        },
        "cold": Value::Object(cold),
        "warmPcm": Value::Object(warm_pcm),
        "warmPremaster": Value::Object(warm_premaster),
    }))
}

fn run() -> Result<(), String> {
    install_signal_handlers();

    let default_repo = repo_root();
    let hem_bin_raw = env::var_os("HEM_BIN")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| default_repo.join("rust/target/release/hem"));
    let hem_bin = resolve_path(&hem_bin_raw)?;
    let hem_root_raw = env::var_os("HEMIOLA_ROOT")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| default_repo.clone());
    let hem_root = resolve_path(&hem_root_raw)?;
    let runs = parse_u32_env("RUNS", 5, 1, 50)?;
    let bars = parse_u32_env("BARS", 8, 1, 32)?;
    let out_json = match env::var_os("OUT_JSON").filter(|v| !v.is_empty()) {
        Some(p) => Some(resolve_path(Path::new(&p))?),
        None => None,
    };

    if !hem_bin.exists() {
        return Err(format!("HEM_BIN not found: {}", hem_bin.display()));
    }
    let meta =
        fs::metadata(&hem_bin).map_err(|e| format!("stat HEM_BIN {}: {e}", hem_bin.display()))?;
    if meta.permissions().mode() & 0o111 == 0 {
        return Err(format!("HEM_BIN is not executable: {}", hem_bin.display()));
    }

    let tmp_base_raw = env::var_os("TMPDIR")
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|h| PathBuf::from(h).join(".cache")))
        .ok_or_else(|| "TMPDIR or HOME must be set".to_string())?;
    let tmp_base = resolve_path(&tmp_base_raw)?;
    let work_tmp = make_temp_dir(&tmp_base)?;
    let _tmp_guard = TempDirGuard(work_tmp.clone());

    let sock_path = work_tmp.join("d.sock");
    let sock_len = sock_path.as_os_str().as_bytes().len();
    if sock_len >= MAX_UNIX_SOCK_BYTES {
        return Err(format!(
            "Socket path too long ({sock_len} bytes): {}",
            sock_path.display()
        ));
    }

    let sample_root = work_tmp.join("samples");
    let out_dir = work_tmp.join("out");
    let script_dir = work_tmp.join("scripts");
    fs::create_dir_all(&out_dir).map_err(|e| format!("create {}: {e}", out_dir.display()))?;
    fs::create_dir_all(&script_dir).map_err(|e| format!("create {}: {e}", script_dir.display()))?;

    let mut isolated_env: BTreeMap<String, String> = env::vars().collect();
    isolated_env.insert(
        "HEMIOLA_ROOT".into(),
        hem_root
            .to_str()
            .ok_or("non-UTF-8 HEMIOLA_ROOT")?
            .to_string(),
    );
    isolated_env.insert(
        "TMPDIR".into(),
        work_tmp.to_str().ok_or("non-UTF-8 TMPDIR")?.to_string(),
    );
    isolated_env.insert(
        "SB_DAEMON_SOCK".into(),
        sock_path
            .to_str()
            .ok_or("non-UTF-8 SB_DAEMON_SOCK")?
            .to_string(),
    );
    isolated_env.insert(
        "HEMIOLA_SAMPLES".into(),
        sample_root
            .to_str()
            .ok_or("non-UTF-8 HEMIOLA_SAMPLES")?
            .to_string(),
    );

    let clk_tck = get_clk_tck();
    let (hardware, cpus) = get_hardware_info(clk_tck);
    let git = get_git_info(&default_repo);

    let version_raw = exec_text(
        &hem_bin,
        &["version"],
        Some(&hem_root),
        Some(&isolated_env),
        Duration::from_secs(60),
    )?;
    let mut engine_info: Value =
        serde_json::from_str(&version_raw).map_err(|e| format!("invalid version JSON: {e}"))?;
    if let Value::Object(ref mut map) = engine_info {
        map.insert("sampleRoot".into(), json!("<temporary>/samples"));
    }
    let hem_bin_sha256 = sha256_file(&hem_bin)?;
    generate_synthetic_samples(&sample_root)?;

    let load_start = read_host_load(cpus);
    let busy_processes_at_start = top_cpu_processes();
    let workloads = make_workloads(bars);
    let ctx = RunCtx {
        hem_bin: &hem_bin,
        hem_root: &hem_root,
        env: &isolated_env,
        sock_path: &sock_path,
        out_dir: &out_dir,
        script_dir: &script_dir,
        runs,
        clk_tck,
        cpus,
    };

    // Run strictly serially: one workload and one daemon at a time.
    let mut results = Vec::with_capacity(workloads.len());
    for wl in &workloads {
        results.push(run_workload(wl, &ctx)?);
    }
    let load_end = read_host_load(cpus);

    let start_flagged = load_start.get("flagged").and_then(Value::as_bool) == Some(true);
    let end_flagged = load_end.get("flagged").and_then(Value::as_bool) == Some(true);
    let workload_flagged = results.iter().any(|r| {
        r.get("hostLoad")
            .and_then(|h| h.get("concurrentLoadFlagged"))
            .and_then(Value::as_bool)
            == Some(true)
    });
    let concurrent_load_flagged = start_flagged || end_flagged || workload_flagged;
    let warning = if concurrent_load_flagged {
        let s_load = load_start.get("load1").cloned().unwrap_or(Value::Null);
        let e_load = load_end.get("load1").cloned().unwrap_or(Value::Null);
        Some(format!(
            "Concurrent host load detected (load1/cpus exceeded {LOAD_RATIO_THRESHOLD}: start={s_load}/{cpus}, end={e_load}/{cpus}). Wall times may be inflated."
        ))
    } else {
        None
    };

    let tick_ms_desc = round_val(1_000.0 / clk_tck as f64, 2).unwrap_or(0.0);
    let binary_name = hem_bin
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| hem_bin.display().to_string());

    let report = json!({
        "schema": "hemiola-issue7-bench-v1",
        "timestamp": iso_timestamp(),
        "serial": true,
        "config": {
            "runs": runs,
            "bars": bars,
            "sampleRate": SAMPLE_RATE,
            "loadRatioThreshold": LOAD_RATIO_THRESHOLD,
        },
        "git": git,
        "binary": {
            "path": binary_name,
            "sha256": hem_bin_sha256,
            "engineInfo": engine_info,
        },
        "hardware": hardware,
        "hostLoad": {
            "start": load_start,
            "end": load_end,
            "concurrentLoadFlagged": concurrent_load_flagged,
            "warning": warning,
            "busyProcessesAtStart": busy_processes_at_start,
        },
        "limitations": [
            format!("CPU time is derived from /proc/<pid>/stat utime+stime ticks (CLK_TCK={clk_tck}, {tick_ms_desc} ms resolution); sub-tick warm runs may quantize to 0 ms."),
            "Peak RSS is daemon kernel VmHWM (KiB) across the process lifetime; warm modes share the cold daemon process so VmHWM reflects the high-water mark reached through that phase.",
            "warm_pcm includes NDJSON Unix-socket RPC plus full WAV write (not just cache lookup).",
            "warm_premaster alternates static master.gainDb (-0.2/-0.1) to bypass the final PCM cache while reusing the stereo pre-master buffer; compileMs is reported separately.",
            "Standalone CLI (hem render) process spawn overhead is excluded; this benchmark isolates the warm-daemon RPC path.",
        ],
        "workloads": results,
    });

    let json_text =
        serde_json::to_string_pretty(&report).map_err(|e| format!("serialize report: {e}"))?;
    if let Some(out_path) = out_json {
        if let Some(parent) = out_path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("create {}: {e}", parent.display()))?;
        }
        fs::write(&out_path, format!("{json_text}\n"))
            .map_err(|e| format!("write {}: {e}", out_path.display()))?;
    }
    println!("{json_text}");
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            if let Some(sig) = interrupted_signal() {
                eprintln!("issue-7 bench interrupted: {err}");
                return ExitCode::from(exit_code_for_signal(sig) as u8);
            }
            eprintln!("issue-7 bench failed: {err}");
            ExitCode::FAILURE
        }
    }
}

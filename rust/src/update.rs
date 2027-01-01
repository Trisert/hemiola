//! Native git source updater for Hemiola.
//! Never writes to stdout (safe to invoke from stdio MCP).

use serde_json::{Value, json};
use std::ffi::{OsStr, OsString};
use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::os::unix::ffi::OsStrExt;
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt, symlink};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};
#[cfg(test)]
use std::time::{SystemTime, UNIX_EPOCH};

const PATH_BEFORE_BLOOD_REL: &str = ".cargo/bin";
const PATH_AFTER_BLOOD_REL: &str = ".local/bin";
const LOCK_REF_MARKER: &str = "ref: \"refs/tags/v";
const MCP_TIMEOUT: Duration = Duration::from_secs(15);

const MAX_ERR_BYTES: usize = 1024;

fn is_numeric_semver(version: &str) -> bool {
    let mut parts = version.split('.');
    let (Some(major), Some(minor), Some(patch), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return false;
    };
    [major, minor, patch]
        .iter()
        .all(|part| !part.is_empty() && part.bytes().all(|b| b.is_ascii_digit()))
}

fn parse_blood_version(lock_text: &str) -> Result<String, String> {
    for line in lock_text.lines() {
        let Some(pos) = line.find(LOCK_REF_MARKER) else {
            continue;
        };
        let rest = &line[pos + LOCK_REF_MARKER.len()..];
        let version = rest.split('"').next().unwrap_or_default();
        if is_numeric_semver(version) {
            return Ok(version.to_string());
        }
        return Err(format!(
            "engine/package.lock has invalid Blood ref `refs/tags/v{version}`; expected numeric semver vX.Y.Z"
        ));
    }
    Err(
        "engine/package.lock does not pin Blood with `ref: \"refs/tags/vX.Y.Z\"`; cannot determine the required Blood toolchain"
            .to_string(),
    )
}

fn read_blood_version(lock_path: &Path) -> Result<String, String> {
    let text = fs::read_to_string(lock_path).map_err(|e| {
        format!(
            "read {}: {e}; expected a Blood pin `ref: \"refs/tags/vX.Y.Z\"`",
            lock_path.display()
        )
    })?;
    parse_blood_version(&text).map_err(|e| {
        format!(
            "{}: {e}; cannot build the staged engine with a known Blood toolchain",
            lock_path.display()
        )
    })
}

fn prepend_path_entries(home: &Path, blood_version: &str) -> Vec<PathBuf> {
    vec![
        home.join(PATH_BEFORE_BLOOD_REL),
        home.join(".blood/toolchains").join(format!("v{blood_version}")),
        home.join(PATH_AFTER_BLOOD_REL),
    ]
}

fn compose_path(home: &Path, blood_version: &str, inherited: Option<&OsStr>) -> OsString {
    let mut path_parts: Vec<OsString> = prepend_path_entries(home, blood_version)
        .into_iter()
        .map(PathBuf::into_os_string)
        .collect();
    if let Some(existing) = inherited
        && !existing.is_empty()
    {
        path_parts.extend(std::env::split_paths(existing).map(PathBuf::into_os_string));
    }
    std::env::join_paths(path_parts).unwrap_or_default()
}

struct Paths {
    home: PathBuf,
    data_dir: PathBuf,
    builds_dir: PathBuf,
    state_file: PathBuf,
    log_file: PathBuf,
    lock_file: PathBuf,
    link: PathBuf,
}

impl Paths {
    fn from_env() -> Result<Self, String> {
        let home = std::env::var_os("HOME")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .ok_or_else(|| "HOME is not set".to_string())?;
        let data_dir = home.join(".local/share/hemiola");
        Ok(Self {
            builds_dir: data_dir.join("builds"),
            state_file: data_dir.join("updater-state.json"),
            log_file: data_dir.join("updater.log"),
            lock_file: data_dir.join("update.lock"),
            link: home.join(".local/bin/hem"),
            home,
            data_dir,
        })
    }
}

/// Entry point for actions `"check"`, `"apply"`, `"rollback"`, and `"local"`.
pub fn run(action: &str) -> Result<Value, String> {
    if !matches!(action, "check" | "apply" | "rollback" | "local") {
        return Err(format!(
            "unknown update action '{action}'; expected check, apply, rollback, or local"
        ));
    }
    let paths = Paths::from_env()?;
    fs::create_dir_all(&paths.data_dir)
        .map_err(|e| format!("create {}: {e}", paths.data_dir.display()))?;
    let lock = OpenOptions::new()
        .create(true)
        .append(true)
        .mode(0o600)
        .open(&paths.lock_file)
        .map_err(|e| format!("open lock {}: {e}", paths.lock_file.display()))?;
    lock.try_lock()
        .map_err(|e| format!("updater lock busy or unavailable: {e}"))?;

    let exe = std::env::current_exe().ok();
    let repo = resolve_repo_from(&paths.state_file, exe.as_deref())?;

    match action {
        "check" => check(&paths, &repo),
        "apply" => apply_update(&paths, &repo, false),
        "local" => apply_update(&paths, &repo, true),
        "rollback" => rollback(&paths, &repo),
        _ => unreachable!(),
    }
}

fn check(paths: &Paths, repo: &Path) -> Result<Value, String> {
    let (cur, target, avail) = validate_repo(paths, repo, false, true)?;
    let launcher = paths
        .link
        .is_symlink()
        .then(|| resolve_link(&paths.link).ok())
        .flatten();
    let version = launcher
        .as_deref()
        .and_then(build_sha)
        .map(str::to_string)
        .unwrap_or_else(|| cur.clone());
    Ok(json!({
        "action": "check",
        "repo": repo.to_string_lossy(),
        "link": paths.link.to_string_lossy(),
        "launcher": launcher.as_ref().map(|p| p.to_string_lossy().into_owned()),
        "version": version,
        "head": cur,
        "target": target,
        "update": avail || version != target,
        "local": false,
    }))
}

fn apply_update(paths: &Paths, repo: &Path, local: bool) -> Result<Value, String> {
    if !paths.link.is_symlink() {
        return Err(format!("{} is not a symlink", paths.link.display()));
    }
    let old_target = resolve_link(&paths.link)?;
    if !is_managed(&old_target, repo, &paths.builds_dir) {
        return Err(format!(
            "refusing to replace unmanaged symlink target: {}",
            old_target.display()
        ));
    }
    let (cur_sha, target_sha, has_update) = validate_repo(paths, repo, local, true)?;
    let action = if local { "local" } else { "apply" };
    if old_target.is_file() && build_sha(&old_target) == Some(target_sha.as_str()) && !has_update {
        log_line(
            paths,
            &format!("up-to-date at {cur_sha} ({})", old_target.display()),
        );
        return Ok(json!({
            "action": action,
            "repo": repo.to_string_lossy(),
            "link": paths.link.to_string_lossy(),
            "launcher": old_target.to_string_lossy(),
            "version": target_sha,
            "head": cur_sha,
            "target": target_sha,
            "local": local,
            "switched": false,
            "upToDate": true,
        }));
    }

    let stage = stage_archive(paths, repo, &target_sha)?;
    let blood_version = read_blood_version(&stage.join("engine/package.lock"))?;
    let stage_name = stage
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| "invalid stage directory name".to_string())?;
    let tag = format!("{}-{}", std::process::id(), &stage_name[..12]);
    let sock = sock_for(paths, &tag)?;
    let rust_dir = stage.join("rust");

    run_cmd(
        build_cmd("cargo", &rust_dir, paths, Some(&sock), Some(&stage), &blood_version).args([
            "build",
            "--release",
            "--locked",
        ]),
        "cargo build",
    )?;
    run_cmd(
        build_cmd("cargo", &rust_dir, paths, Some(&sock), Some(&stage), &blood_version).args([
            "test",
            "--release",
            "--locked",
        ]),
        "cargo test",
    )?;

    let launcher = write_launcher(&stage, &sock)?;
    run_cmd(
        build_cmd(&launcher, &stage, paths, Some(&sock), Some(&stage), &blood_version).arg("doctor"),
        "hem doctor",
    )?;
    run_cmd(
        build_cmd(&launcher, &stage, paths, Some(&sock), Some(&stage), &blood_version).args([
            "check",
            "examples/v2-headless.js",
            "--strict",
        ]),
        "hem check",
    )?;
    let dsp_version = verify_mcp(paths, &launcher, &stage, &sock, MCP_TIMEOUT, &blood_version)?;

    if resolve_link(&paths.link)? != old_target
        || git(repo, &["rev-parse", "HEAD"])? != cur_sha
        || git(repo, &["symbolic-ref", "--short", "HEAD"])? != "main"
        || !git(repo, &["status", "--porcelain", "--untracked-files=all"])?.is_empty()
    {
        return Err("installation changed during build; switch cancelled".to_string());
    }
    if !local {
        git(
            repo,
            &["merge", "--ff-only", "--no-overwrite-ignore", &target_sha],
        )?;
    }

    let ts = now_utc();
    let prev_state = fs::read(&paths.state_file).ok();
    let state = json!({
        "repo": repo.to_string_lossy(),
        "previous": old_target.to_string_lossy(),
        "current": launcher.to_string_lossy(),
        "old_sha": cur_sha,
        "new_sha": target_sha,
        "local": local,
        "timestamp": ts,
    });
    write_state(paths, &state)?;
    if let Err(err) = atomic_symlink(&paths.link, &launcher) {
        if let Some(bytes) = prev_state {
            let _ = write_state_bytes(paths, &bytes);
        }
        return Err(err);
    }

    log_line(
        paths,
        &format!(
            "switched {}: {} -> {} ({} -> {}, old daemon retained)",
            paths.link.display(),
            old_target.display(),
            launcher.display(),
            short_sha(&cur_sha),
            short_sha(&target_sha),
        ),
    );
    Ok(json!({
        "action": action,
        "repo": repo.to_string_lossy(),
        "link": paths.link.to_string_lossy(),
        "launcher": launcher.to_string_lossy(),
        "previous": old_target.to_string_lossy(),
        "version": target_sha,
        "oldSha": cur_sha,
        "newSha": target_sha,
        "dspVersion": dsp_version,
        "local": local,
        "switched": true,
        "timestamp": ts,
    }))
}

fn rollback(paths: &Paths, repo: &Path) -> Result<Value, String> {
    let raw = fs::read_to_string(&paths.state_file)
        .map_err(|e| format!("no saved state at {}: {e}", paths.state_file.display()))?;
    let state: Value =
        serde_json::from_str(&raw).map_err(|e| format!("invalid state JSON: {e}"))?;
    let prev_str = state
        .get("previous")
        .and_then(Value::as_str)
        .ok_or_else(|| "state missing 'previous'".to_string())?;
    let cur_str = state
        .get("current")
        .and_then(Value::as_str)
        .ok_or_else(|| "state missing 'current'".to_string())?;

    let prev = fs::canonicalize(prev_str)
        .map_err(|e| format!("invalid rollback target {prev_str}: {e}"))?;
    if !prev.is_file() || !is_managed(&prev, repo, &paths.builds_dir) {
        return Err(format!("invalid rollback target: {}", prev.display()));
    }
    if !paths.link.is_symlink() {
        return Err(format!("{} is not a symlink", paths.link.display()));
    }
    let cur = resolve_link(&paths.link)?;
    let expected_cur = fs::canonicalize(cur_str).unwrap_or_else(|_| PathBuf::from(cur_str));
    if !is_managed(&cur, repo, &paths.builds_dir) || cur != expected_cur {
        return Err(format!(
            "refusing to rollback unmanaged symlink target: {}",
            cur.display()
        ));
    }

    let ts = now_utc();
    let prev_state = raw.into_bytes();
    let next_state = json!({
        "repo": repo.to_string_lossy(),
        "previous": cur.to_string_lossy(),
        "current": prev.to_string_lossy(),
        "timestamp": ts,
    });
    atomic_symlink(&paths.link, &prev)?;
    if let Err(err) = write_state(paths, &next_state) {
        let _ = atomic_symlink(&paths.link, &cur);
        let _ = write_state_bytes(paths, &prev_state);
        return Err(err);
    }

    let version = build_sha(&prev)
        .map(str::to_string)
        .or_else(|| {
            state
                .get("old_sha")
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .unwrap_or_else(|| env!("CARGO_PKG_VERSION").to_string());
    log_line(
        paths,
        &format!(
            "rolled back {}: {} -> {} (old daemon retained)",
            paths.link.display(),
            cur.display(),
            prev.display(),
        ),
    );
    Ok(json!({
        "action": "rollback",
        "repo": repo.to_string_lossy(),
        "link": paths.link.to_string_lossy(),
        "launcher": prev.to_string_lossy(),
        "previous": cur.to_string_lossy(),
        "version": version,
        "switched": true,
        "timestamp": ts,
    }))
}

fn resolve_repo_from(state_file: &Path, exe: Option<&Path>) -> Result<PathBuf, String> {
    if let Ok(text) = fs::read_to_string(state_file)
        && let Ok(val) = serde_json::from_str::<Value>(&text)
        && let Some(repo_str) = val.get("repo").and_then(Value::as_str)
    {
        let candidate = PathBuf::from(repo_str);
        if candidate.join(".git").exists() {
            return fs::canonicalize(&candidate)
                .map_err(|e| format!("canonicalize repo {}: {e}", candidate.display()));
        }
    }
    if let Some(exe_path) = exe {
        let start = fs::canonicalize(exe_path).unwrap_or_else(|_| exe_path.to_path_buf());
        for anc in start.ancestors() {
            if anc.join(".git").exists() {
                return Ok(anc.to_path_buf());
            }
        }
    }
    Err("could not locate hemiola git repo from state or executable ancestors".to_string())
}

fn validate_repo(
    paths: &Paths,
    repo: &Path,
    local: bool,
    do_fetch: bool,
) -> Result<(String, String, bool), String> {
    if !repo.join(".git").exists() {
        return Err(format!("not a git source install: {}", repo.display()));
    }
    let origin = git(repo, &["remote", "get-url", "origin"])?;
    if !valid_origin(&origin) {
        return Err("expected the official Trisert/hemiola origin".into());
    }
    if git(repo, &["symbolic-ref", "--short", "HEAD"])? != "main" {
        return Err("branch must be main".to_string());
    }
    if !git(repo, &["status", "--porcelain", "--untracked-files=all"])?.is_empty() {
        return Err("working tree is not clean".to_string());
    }
    let cur_sha = git(repo, &["rev-parse", "HEAD"])?;
    if !is_hex_sha(&cur_sha) {
        return Err(format!("invalid HEAD sha: {cur_sha}"));
    }
    if local {
        return Ok((cur_sha.clone(), cur_sha, false));
    }
    if do_fetch {
        git(
            repo,
            &[
                "fetch",
                "--no-tags",
                "origin",
                "refs/heads/main:refs/remotes/origin/main",
            ],
        )?;
    }
    let target_sha = git(repo, &["rev-parse", "origin/main"])?;
    if !is_hex_sha(&target_sha) {
        return Err(format!("invalid origin/main sha: {target_sha}"));
    }
    let counts = git(
        repo,
        &["rev-list", "--left-right", "--count", "HEAD...origin/main"],
    )?;
    let mut parts = counts.split_whitespace();
    let ahead: u64 = parts
        .next()
        .and_then(|v| v.parse().ok())
        .ok_or_else(|| format!("unexpected rev-list output: {counts}"))?;
    let behind: u64 = parts
        .next()
        .and_then(|v| v.parse().ok())
        .ok_or_else(|| format!("unexpected rev-list output: {counts}"))?;

    if ahead > 0
        && behind == 0
        && paths.link.is_symlink()
        && resolve_link(&paths.link)
            .ok()
            .as_deref()
            .and_then(build_sha)
            == Some(cur_sha.as_str())
    {
        log_line(
            paths,
            &format!("installed main is {ahead} local commit(s) ahead; keeping current build"),
        );
        return Ok((cur_sha.clone(), cur_sha, false));
    }
    let is_ancestor = Command::new("git")
        .arg("-C")
        .arg(repo)
        .args(["merge-base", "--is-ancestor", "HEAD", "origin/main"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|e| format!("git merge-base: {e}"))?
        .success();
    if ahead > 0 || !is_ancestor {
        return Err(format!(
            "local main ahead or diverged (ahead={ahead}, behind={behind})"
        ));
    }
    Ok((cur_sha, target_sha, behind > 0))
}

fn stage_archive(paths: &Paths, repo: &Path, sha: &str) -> Result<PathBuf, String> {
    fs::create_dir_all(&paths.builds_dir)
        .map_err(|e| format!("create {}: {e}", paths.builds_dir.display()))?;
    let mut stage = paths.builds_dir.join(sha);
    if stage.exists() {
        let stamp = now_utc().replace([':', '-'], "");
        stage = paths
            .builds_dir
            .join(format!("{sha}-{stamp}-{}", std::process::id()));
    }
    DirBuilder::new()
        .mode(0o700)
        .create(&stage)
        .map_err(|e| e.to_string())?;
    // Materialize the exact tested tree without touching the user's index.
    let index = paths
        .builds_dir
        .join(format!(".index-{}", std::process::id()));
    let git = || {
        let mut cmd = Command::new("git");
        cmd.arg("-C").arg(repo).env("GIT_INDEX_FILE", &index);
        cmd
    };
    run_cmd(git().args(["read-tree", sha]), "git read-tree")?;
    let result = run_cmd(
        git()
            .args(["checkout-index", "--all"])
            .arg(format!("--prefix={}/", stage.display())),
        "git checkout-index",
    );
    let _ = fs::remove_file(index);
    result?;
    Ok(stage)
}

fn sock_for(paths: &Paths, tag: &str) -> Result<PathBuf, String> {
    let uid = current_uid()?;
    let mut sock = paths
        .data_dir
        .join("sockets")
        .join(format!("hm-{tag}.sock"));
    if sock.as_os_str().as_bytes().len() > 100 {
        let short: String = tag.chars().take(12).collect();
        sock = PathBuf::from(format!("/tmp/hm-{uid}")).join(format!("s-{short}.sock"));
    }
    let parent = sock
        .parent()
        .ok_or_else(|| "socket path has no parent".to_string())?;
    DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(parent)
        .map_err(|e| format!("create socket dir {}: {e}", parent.display()))?;
    let meta = fs::symlink_metadata(parent)
        .map_err(|e| format!("stat socket dir {}: {e}", parent.display()))?;
    if meta.file_type().is_symlink()
        || !meta.is_dir()
        || meta.uid() != uid
        || meta.mode() & 0o077 != 0
    {
        return Err("socket directory must be private".to_string());
    }
    Ok(sock)
}

fn current_uid() -> Result<u32, String> {
    if let Ok(meta) = fs::metadata("/proc/self") {
        return Ok(meta.uid());
    }
    let out = run_cmd(Command::new("id").arg("-u"), "id -u")?;
    out.parse::<u32>()
        .map_err(|_| format!("invalid uid: {out}"))
}

fn write_launcher(stage: &Path, sock: &Path) -> Result<PathBuf, String> {
    let bin_path = fs::canonicalize(stage.join("rust/target/release/hem"))
        .map_err(|e| format!("canonicalize built binary: {e}"))?;
    let launcher = stage.join("hem");
    let body = format!(
        "#!/bin/sh\nexport SB_DAEMON_SOCK={}\nexport HEMIOLA_ROOT={}\nexec {} \"$@\"\n",
        sh_quote(&sock.to_string_lossy()),
        sh_quote(&stage.to_string_lossy()),
        sh_quote(&bin_path.to_string_lossy()),
    );
    fs::write(&launcher, body).map_err(|e| format!("write launcher: {e}"))?;
    fs::set_permissions(&launcher, fs::Permissions::from_mode(0o755))
        .map_err(|e| format!("chmod launcher: {e}"))?;
    Ok(launcher)
}

fn sh_quote(s: &str) -> String {
    if !s.is_empty()
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_@%+=:,./-".contains(&b))
    {
        s.to_string()
    } else {
        format!("'{}'", s.replace('\'', "'\\''"))
    }
}

fn verify_mcp(
    paths: &Paths,
    launcher: &Path,
    stage: &Path,
    sock: &Path,
    timeout: Duration,
    blood_version: &str,
) -> Result<Option<String>, String> {
    let err_path = stage.join("mcp-verify.stderr");
    let err_file =
        File::create(&err_path).map_err(|e| format!("create {}: {e}", err_path.display()))?;
    let mut child = build_cmd(launcher, stage, paths, Some(sock), Some(stage), blood_version)
        .arg("mcp")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::from(err_file))
        .spawn()
        .map_err(|e| format!("spawn candidate mcp: {e}"))?;

    let result = (|| -> Result<Option<String>, String> {
        let mut stdin = child
            .stdin
            .take()
            .ok_or_else(|| "candidate mcp missing stdin".to_string())?;
        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "candidate mcp missing stdout".to_string())?;
        let (tx, rx) = mpsc::channel::<Result<String, String>>();
        thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) => break,
                    Ok(_) => {
                        if tx.send(Ok(line.clone())).is_err() {
                            break;
                        }
                    }
                    Err(e) => {
                        let _ = tx.send(Err(e.to_string()));
                        break;
                    }
                }
            }
        });

        let send = |stdin: &mut std::process::ChildStdin, msg: &Value| -> Result<(), String> {
            let mut bytes = serde_json::to_vec(msg).map_err(|e| format!("encode mcp: {e}"))?;
            bytes.push(b'\n');
            stdin
                .write_all(&bytes)
                .map_err(|e| format!("write mcp: {e}"))?;
            stdin.flush().map_err(|e| format!("flush mcp: {e}"))
        };
        let recv = |req_id: u64| -> Result<Value, String> {
            let deadline = Instant::now() + timeout;
            loop {
                let wait = deadline.saturating_duration_since(Instant::now());
                if wait.is_zero() {
                    return Err(format!("MCP response timeout for id={req_id}"));
                }
                match rx.recv_timeout(wait) {
                    Ok(Ok(line)) => {
                        let t = line.trim();
                        if t.is_empty() {
                            continue;
                        }
                        let msg: Value = serde_json::from_str(t)
                            .map_err(|e| format!("invalid mcp JSON: {e}"))?;
                        if msg.get("id").and_then(Value::as_u64) == Some(req_id) {
                            return Ok(msg);
                        }
                    }
                    Ok(Err(e)) => return Err(format!("read mcp stdout: {e}")),
                    Err(mpsc::RecvTimeoutError::Timeout) => {
                        return Err(format!("MCP response timeout for id={req_id}"));
                    }
                    Err(mpsc::RecvTimeoutError::Disconnected) => {
                        return Err("MCP server exited before responding".to_string());
                    }
                }
            }
        };

        send(
            &mut stdin,
            &json!({
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": {"name": "hemiola-updater", "version": "1"}
                }
            }),
        )?;
        let r1 = recv(1)?;
        if r1.get("error").is_some() || !r1.get("result").is_some_and(Value::is_object) {
            return Err(format!("MCP initialize failed: {r1}"));
        }
        send(
            &mut stdin,
            &json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
        )?;
        send(
            &mut stdin,
            &json!({
                "jsonrpc": "2.0",
                "id": 2,
                "method": "tools/call",
                "params": {"name": "engine_info", "arguments": {}}
            }),
        )?;
        let r2 = recv(2)?;
        let res = r2
            .get("result")
            .filter(|v| v.is_object())
            .ok_or_else(|| format!("engine_info call failed: {r2}"))?;
        if r2.get("error").is_some() || res.get("isError").and_then(Value::as_bool) == Some(true) {
            return Err(format!("engine_info call failed: {r2}"));
        }
        let info = res
            .get("structuredContent")
            .filter(|v| v.is_object())
            .cloned()
            .or_else(|| {
                res.get("content")
                    .and_then(Value::as_array)
                    .and_then(|arr| {
                        arr.iter().find_map(|item| {
                            (item.get("type").and_then(Value::as_str) == Some("text"))
                                .then(|| item.get("text").and_then(Value::as_str))
                                .flatten()
                                .filter(|t| t.trim_start().starts_with('{'))
                                .and_then(|t| serde_json::from_str::<Value>(t).ok())
                        })
                    })
            })
            .ok_or_else(|| format!("incompatible engine_info: {res}"))?;
        if info.get("compatible").and_then(Value::as_bool) != Some(true) {
            return Err(format!("incompatible engine_info: {res}"));
        }
        let dsp = info
            .get("dspVersion")
            .and_then(Value::as_str)
            .map(str::to_string);
        let pid = info
            .get("daemon")
            .and_then(|d| d.get("pid"))
            .and_then(Value::as_u64);
        log_line(
            paths,
            &format!(
                "verified DSP {} daemon PID {}",
                dsp.as_deref().unwrap_or("unknown"),
                pid.map_or_else(|| "unknown".to_string(), |p| p.to_string()),
            ),
        );
        Ok(dsp)
    })();

    stop_child(&mut child);
    result
}

fn stop_child(child: &mut Child) {
    drop(child.stdin.take());
    let deadline = Instant::now() + Duration::from_secs(1);
    while Instant::now() < deadline {
        match child.try_wait() {
            Ok(Some(_)) => return,
            Ok(None) => thread::sleep(Duration::from_millis(25)),
            Err(_) => break,
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn build_cmd(
    program: impl AsRef<OsStr>,
    cwd: &Path,
    paths: &Paths,
    sock: Option<&Path>,
    root: Option<&Path>,
    blood_version: &str,
) -> Command {
    let mut cmd = Command::new(program);
    cmd.current_dir(cwd).env_remove("CARGO_TARGET_DIR");
    let joined_path = compose_path(
        &paths.home,
        blood_version,
        std::env::var_os("PATH").as_deref(),
    );
    cmd.env("PATH", joined_path);
    if let Some(r) = root {
        cmd.env("CARGO_TARGET_DIR", r.join("rust/target"));
        cmd.env("HEMIOLA_ROOT", r);
    }
    if let Some(s) = sock {
        cmd.env("SB_DAEMON_SOCK", s);
    }
    cmd
}

fn run_cmd(cmd: &mut Command, label: &str) -> Result<String, String> {
    let out = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("{label}: {e}"))?;
    if !out.status.success() {
        let detail = if !out.stderr.is_empty() {
            &out.stderr
        } else {
            &out.stdout
        };
        let text = String::from_utf8_lossy(detail);
        let msg = truncate_tail(text.trim(), MAX_ERR_BYTES);
        return Err(format!("{label} failed ({}): {msg}", out.status));
    }
    Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn git(repo: &Path, args: &[&str]) -> Result<String, String> {
    run_cmd(
        Command::new("git").arg("-C").arg(repo).args(args),
        &format!("git {}", args.first().copied().unwrap_or("")),
    )
}

fn valid_origin(origin: &str) -> bool {
    matches!(
        origin,
        "https://github.com/Trisert/hemiola.git"
            | "git@github.com:Trisert/hemiola.git"
            | "ssh://git@github.com/Trisert/hemiola.git"
    )
}

fn is_hex_sha(s: &str) -> bool {
    (s.len() == 40 || s.len() == 64)
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn short_sha(s: &str) -> &str {
    &s[..s.len().min(12)]
}

fn build_sha(target: &Path) -> Option<&str> {
    target
        .parent()
        .and_then(Path::file_name)
        .and_then(OsStr::to_str)
        .and_then(|n| n.split('-').next())
        .filter(|s| is_hex_sha(s))
}

fn resolve_link(link: &Path) -> Result<PathBuf, String> {
    let raw = fs::read_link(link).map_err(|e| format!("readlink {}: {e}", link.display()))?;
    let joined = if raw.is_absolute() {
        raw
    } else {
        link.parent()
            .ok_or_else(|| format!("link {} has no parent", link.display()))?
            .join(raw)
    };
    fs::canonicalize(&joined).map_err(|e| format!("resolve {}: {e}", joined.display()))
}

fn is_managed(target: &Path, repo: &Path, builds_dir: &Path) -> bool {
    let repo_bin = fs::canonicalize(repo.join("rust/target/release/hem"))
        .or_else(|_| fs::canonicalize(repo).map(|r| r.join("rust/target/release/hem")));
    if repo_bin.as_deref().ok() == Some(target) {
        return true;
    }
    let builds_canon = fs::canonicalize(builds_dir).unwrap_or_else(|_| builds_dir.to_path_buf());
    target.file_name() == Some(OsStr::new("hem"))
        && target.parent().and_then(Path::parent) == Some(builds_canon.as_path())
}

fn atomic_symlink(link: &Path, target: &Path) -> Result<(), String> {
    let parent = link
        .parent()
        .ok_or_else(|| format!("link {} has no parent", link.display()))?;
    fs::create_dir_all(parent).map_err(|e| format!("create {}: {e}", parent.display()))?;
    let name = link
        .file_name()
        .and_then(OsStr::to_str)
        .ok_or_else(|| "invalid link name".to_string())?;
    let tmp = parent.join(format!(".{name}.tmp.{}", std::process::id()));
    if tmp.is_symlink() {
        let _ = fs::remove_file(&tmp);
    }
    symlink(target, &tmp).map_err(|e| format!("symlink {}: {e}", tmp.display()))?;
    if let Err(e) = fs::rename(&tmp, link) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("replace {}: {e}", link.display()));
    }
    Ok(())
}

fn write_state(paths: &Paths, data: &Value) -> Result<(), String> {
    let mut bytes = serde_json::to_vec_pretty(data).map_err(|e| format!("encode state: {e}"))?;
    bytes.push(b'\n');
    write_state_bytes(paths, &bytes)
}

fn write_state_bytes(paths: &Paths, bytes: &[u8]) -> Result<(), String> {
    fs::create_dir_all(&paths.data_dir)
        .map_err(|e| format!("create {}: {e}", paths.data_dir.display()))?;
    let tmp = paths
        .data_dir
        .join(format!(".updater-state.{}.tmp", std::process::id()));
    let write_res = (|| -> Result<(), std::io::Error> {
        let mut f = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .mode(0o600)
            .open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()
    })();
    if let Err(e) = write_res {
        let _ = fs::remove_file(&tmp);
        return Err(format!("write state temp: {e}"));
    }
    if let Err(e) = fs::rename(&tmp, &paths.state_file) {
        let _ = fs::remove_file(&tmp);
        return Err(format!("replace state {}: {e}", paths.state_file.display()));
    }
    Ok(())
}

fn log_line(paths: &Paths, msg: &str) {
    let _ = fs::create_dir_all(&paths.data_dir);
    if let Ok(mut f) = OpenOptions::new()
        .create(true)
        .append(true)
        .mode(0o600)
        .open(&paths.log_file)
    {
        let _ = writeln!(f, "{} {msg}", now_utc());
    }
}

fn truncate_tail(s: &str, max_bytes: usize) -> &str {
    if s.len() <= max_bytes {
        return s;
    }
    let mut start = s.len() - max_bytes;
    while !s.is_char_boundary(start) {
        start += 1;
    }
    &s[start..]
}

use crate::sessions::now_iso as now_utc;

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "hemiola-update-test-{name}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn rollback_restores_previous_launcher_and_preserves_sessions() {
        let home = fs::canonicalize(temp_dir("rollback")).unwrap();
        let paths = Paths {
            home: home.clone(),
            data_dir: home.clone(),
            builds_dir: home.join("builds"),
            state_file: home.join("state.json"),
            log_file: home.join("log"),
            lock_file: home.join("lock"),
            link: home.join("hem"),
        };
        let old = home.join("rust/target/release/hem");
        let new = paths.builds_dir.join("candidate/hem");
        for file in [&old, &new] {
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, "fixture").unwrap();
        }
        symlink(&new, &paths.link).unwrap();
        write_state(&paths, &json!({"previous":old,"current":new})).unwrap();
        rollback(&paths, &home).unwrap();
        assert_eq!(resolve_link(&paths.link).unwrap(), old);
        rollback(&paths, &home).unwrap();
        assert_eq!(resolve_link(&paths.link).unwrap(), new);
        fs::remove_file(&old).unwrap();
        assert!(rollback(&paths, &home).is_err());
        assert_eq!(resolve_link(&paths.link).unwrap(), new);
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn valid_origin_matches_expected_remotes() {
        assert!(valid_origin("https://github.com/Trisert/hemiola.git"));
        assert!(valid_origin("git@github.com:Trisert/hemiola.git"));
        assert!(valid_origin("ssh://git@github.com/Trisert/hemiola.git"));
        assert!(!valid_origin("http://github.com/Trisert/hemiola.git"));
        assert!(!valid_origin("https://github.com/other/hemiola.git"));
        assert!(!valid_origin(
            "https://github.com/Trisert/hemiola.git/extra"
        ));
    }

    #[test]
    fn resolve_repo_prefers_state_then_exe_ancestor() {
        let dir = temp_dir("repo");
        let state_repo = dir.join("state-repo");
        let exe_repo = dir.join("exe-repo");
        let exe = exe_repo.join("rust/target/release/hem");
        fs::create_dir_all(state_repo.join(".git")).unwrap();
        fs::create_dir_all(exe_repo.join(".git")).unwrap();
        fs::create_dir_all(exe.parent().unwrap()).unwrap();
        fs::write(&exe, b"").unwrap();

        let state_file = dir.join("updater-state.json");
        fs::write(&state_file, json!({"repo": state_repo}).to_string()).unwrap();
        assert_eq!(
            resolve_repo_from(&state_file, Some(&exe)).unwrap(),
            fs::canonicalize(&state_repo).unwrap()
        );

        fs::remove_file(&state_file).unwrap();
        assert_eq!(
            resolve_repo_from(&state_file, Some(&exe)).unwrap(),
            fs::canonicalize(&exe_repo).unwrap()
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn atomic_symlink_and_managed_checks() {
        let dir = temp_dir("link");
        let repo = dir.join("repo");
        let builds = dir.join("builds");
        let sha = "993e62852d0966c426eec064c9a26381a964f34e";
        let launcher = builds.join(sha).join("hem");
        let repo_bin = repo.join("rust/target/release/hem");
        let outside = dir.join("outside/hem");
        for p in [&launcher, &repo_bin, &outside] {
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, b"#!/bin/sh\n").unwrap();
        }
        let link = dir.join("bin/hem");
        atomic_symlink(&link, &repo_bin).unwrap();
        assert_eq!(
            resolve_link(&link).unwrap(),
            fs::canonicalize(&repo_bin).unwrap()
        );
        assert!(is_managed(&resolve_link(&link).unwrap(), &repo, &builds));

        atomic_symlink(&link, &launcher).unwrap();
        let resolved = resolve_link(&link).unwrap();
        assert_eq!(resolved, fs::canonicalize(&launcher).unwrap());
        assert!(is_managed(&resolved, &repo, &builds));
        assert_eq!(build_sha(&resolved), Some(sha));
        assert!(!is_managed(
            &fs::canonicalize(&outside).unwrap(),
            &repo,
            &builds
        ));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn quote_timestamp_and_action_validation() {
        assert_eq!(sh_quote("/tmp/hm-1/hem"), "/tmp/hm-1/hem");
        assert_eq!(sh_quote("/tmp/a b'c/hem"), "'/tmp/a b'\\''c/hem'");
        assert!(run("bogus").is_err());
    }

    #[test]
    fn parse_blood_version_reads_semver_tags() {
        for version in ["0.0.23", "0.0.30"] {
            let lock = format!(
                "Lock {{\n  deps: [\n    LockedDep {{\n      name: \"audio\"\n      ref: \"refs/tags/v{version}\"\n    }}\n  ]\n}}\n"
            );
            assert_eq!(parse_blood_version(&lock).unwrap(), version);
        }
    }

    #[test]
    fn parse_blood_version_rejects_malformed_locks() {
        for lock in [
            "",
            "Lock { deps: [] }",
            "ref: \"refs/tags/v\"",
            "ref: \"refs/tags/v0.0\"",
            "ref: \"refs/tags/v0.0.x\"",
            "ref: \"refs/tags/v0.0.30-rc1\"",
            "ref: \"refs/heads/main\"",
        ] {
            let err = parse_blood_version(lock).unwrap_err();
            assert!(
                err.contains("engine/package.lock") && err.contains("refs/tags/v"),
                "unexpected error for {lock:?}: {err}"
            );
        }
    }

    #[test]
    fn read_blood_version_requires_lockfile() {
        let dir = temp_dir("blood-lock");
        let missing = dir.join("missing.lock");
        let err = read_blood_version(&missing).unwrap_err();
        assert!(err.contains("missing.lock"), "{err}");
        let malformed = dir.join("package.lock");
        fs::write(&malformed, "Lock { deps: [] }").unwrap();
        let err = read_blood_version(&malformed).unwrap_err();
        assert!(
            err.contains("package.lock") && err.contains("refs/tags/v"),
            "{err}"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn path_prepends_cargo_then_locked_blood_toolchain_then_local_bin() {
        let home = Path::new("/home/tester");
        for version in ["0.0.23", "0.0.30"] {
            assert_eq!(
                prepend_path_entries(home, version),
                vec![
                    home.join(".cargo/bin"),
                    home.join(format!(".blood/toolchains/v{version}")),
                    home.join(".local/bin"),
                ]
            );
        }
        let path = compose_path(home, "0.0.30", Some(OsStr::new("/usr/bin:/bin")));
        let parts: Vec<PathBuf> = std::env::split_paths(&path).collect();
        assert_eq!(parts[0], home.join(".cargo/bin"));
        assert_eq!(parts[1], home.join(".blood/toolchains/v0.0.30"));
        assert_eq!(parts[2], home.join(".local/bin"));
        assert_eq!(parts[3], PathBuf::from("/usr/bin"));
        assert_eq!(parts[4], PathBuf::from("/bin"));
    }
}

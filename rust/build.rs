use std::env;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::Command;

const LOCK_REF_MARKER: &str = "ref: \"refs/tags/v";

fn blood_bin_name() -> &'static str {
    if cfg!(windows) { "blood.exe" } else { "blood" }
}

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

fn blood_version_from_lock(lock_text: &str) -> Result<String, String> {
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
        "engine/package.lock does not contain `ref: \"refs/tags/vX.Y.Z\"` for the Blood package"
            .to_string(),
    )
}

fn is_executable_file(path: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(path) else {
        return false;
    };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn absolute_path(path: PathBuf) -> PathBuf {
    if path.is_absolute() {
        path
    } else if let Ok(cwd) = env::current_dir() {
        cwd.join(path)
    } else {
        path
    }
}

fn query_blood_version(path: &Path) -> Result<String, String> {
    let output = Command::new(path)
        .arg("--version")
        .output()
        .map_err(|e| format!("failed to run `{} --version`: {e}", path.display()))?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(format!(
            "`{} --version` failed ({}): {detail}",
            path.display(),
            output.status
        ));
    }
    if stdout.is_empty() && !stderr.is_empty() {
        Ok(stderr)
    } else {
        Ok(stdout)
    }
}

fn version_matches(output: &str, required: &str) -> bool {
    if required.is_empty() {
        return false;
    }
    let is_token_char = |c: char| c.is_ascii_digit() || c == '.';
    let mut start = 0;
    while let Some(found) = output[start..].find(required) {
        let idx = start + found;
        let end = idx + required.len();
        let before = output[..idx].chars().next_back();
        let after = output[end..].chars().next();
        let before_ok = before.is_none_or(|c| !is_token_char(c));
        let after_ok = after.is_none_or(|c| !is_token_char(c));
        if before_ok && after_ok {
            return true;
        }
        start = idx + 1;
        if start >= output.len() {
            break;
        }
    }
    false
}

fn blood_executable(required: &str) -> PathBuf {
    let bin = blood_bin_name();
    let mut path_found: Option<(PathBuf, Result<String, String>)> = None;
    if let Some(path_var) = env::var_os("PATH") {
        for dir in env::split_paths(&path_var) {
            let candidate = absolute_path(dir.join(bin));
            if !is_executable_file(&candidate) {
                continue;
            }
            let version = query_blood_version(&candidate);
            match &version {
                Ok(text) if version_matches(text, required) => return candidate,
                _ => {
                    if path_found.is_none() {
                        path_found = Some((candidate, version));
                    }
                }
            }
        }
    }

    let home = env::var_os("HOME").map(PathBuf::from);
    let expected_rel = format!(".blood/toolchains/v{required}/{bin}");
    let expected_display = format!("$HOME/{expected_rel}");
    let expected = home
        .as_ref()
        .map(|h| absolute_path(h.join(".blood/toolchains").join(format!("v{required}")).join(bin)));
    let mut toolchain_found = None;
    if let Some(candidate) = expected.as_ref()
        && is_executable_file(candidate)
    {
        let version = query_blood_version(candidate);
        match &version {
            Ok(text) if version_matches(text, required) => return candidate.clone(),
            _ => toolchain_found = Some(version),
        }
    }

    let path_desc = match &path_found {
        Some((path, Ok(text))) => format!("{} reports `{text}`", path.display()),
        Some((path, Err(err))) => format!("{} failed version check ({err})", path.display()),
        None => "not found".to_string(),
    };
    let expected_desc = match &expected {
        Some(path) => format!("{} ({expected_display})", path.display()),
        None => format!("{expected_display} (HOME is not set)"),
    };
    let toolchain_desc = match &toolchain_found {
        Some(Ok(text)) => format!("; that toolchain reports `{}`", text.trim()),
        Some(Err(err)) => format!("; that toolchain failed version check ({err})"),
        None => String::new(),
    };
    panic!(
        "Hemiola requires pinned Blood {required} (from engine/package.lock). \
         PATH `blood`: {path_desc}. Expected toolchain path: {expected_desc}{toolchain_desc}. \
         Install Blood v{required} on PATH or under {expected_display}."
    );
}

fn watch_blood_sources(dir: &Path, watched_dirs: &mut BTreeSet<PathBuf>) {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            // Exclude legacy workspace caches; dependencies are pinned by the lock.
            if path.file_name().is_some_and(|name| name == ".blood") {
                continue;
            }
            watch_blood_sources(&path, watched_dirs);
        } else if path.extension().is_some_and(|ext| ext == "blood") {
            if let Some(parent) = path.parent() {
                watched_dirs.insert(parent.to_path_buf());
            }
        }
    }
}

fn main() {
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let engine_dir = manifest.join("../engine");
    let engine_dir = engine_dir.canonicalize().expect("resolve engine directory");
    println!("cargo:rerun-if-changed=../engine/package.lock");

    // Keep pkg fetch/check from silently rewriting the lock. A frozen build must
    // use exactly the revision and content hash reviewed into package.lock.
    let lock_path = engine_dir.join("package.lock");
    let lock_before = std::fs::read(&lock_path).expect("read engine/package.lock");
    let lock_text = String::from_utf8_lossy(&lock_before);
    let required_blood = blood_version_from_lock(&lock_text)
        .unwrap_or_else(|err| panic!("{err}; cannot select the Blood compiler for the engine build"));

    let blood = blood_executable(&required_blood);
    println!("cargo:rerun-if-changed=../engine/engine.blood");
    println!("cargo:rerun-if-changed=../engine/package.blood");
    println!("cargo:rerun-if-changed=guest/strudel-guest.js");
    println!("cargo:rerun-if-changed=src/converter.js");
    println!("cargo:rerun-if-env-changed=PATH");
    println!("cargo:rerun-if-env-changed=BLOOD_VERSION");
    println!("cargo:rerun-if-changed={}", blood.display());

    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let out_dir = manifest.join("target/engine-native");
    std::fs::create_dir_all(&out_dir).expect("create engine-native dir");
    let lib_file = if target_os == "macos" { "libhem_engine.dylib" } else { "libhem_engine.so" };
    let lib_path = out_dir.join(lib_file);

    // Fetch exactly the lockfile-selected package before compiling. Do not ignore
    // failures: otherwise a stale cache can silently produce a stale cdylib.
    let fetch = Command::new(&blood)
        .args(["pkg", "fetch"])
        .current_dir(&engine_dir)
        .status()
        .expect("failed to run `blood pkg fetch`");
    assert!(fetch.success(), "`blood pkg fetch` failed for engine/package.lock");

    let check = Command::new(&blood)
        .arg("check")
        .current_dir(&engine_dir)
        .status()
        .expect("failed to run `blood check`");
    assert!(check.success(), "`blood check` failed for the locked engine package");
    let lock_after = std::fs::read(&lock_path).expect("re-read engine/package.lock");
    assert_eq!(
        lock_before, lock_after,
        "Blood changed engine/package.lock during fetch/check; review and commit the new lock before building"
    );

    // Track directories containing local .blood files (Cargo notices additions
    // as well as edits), excluding legacy cache internals.
    let mut watched_dirs = BTreeSet::new();
    watch_blood_sources(&engine_dir, &mut watched_dirs);
    for dir in watched_dirs {
        println!("cargo:rerun-if-changed={}", dir.display());
    }
    let locked_hash = lock_text
        .lines()
        .find_map(|line| line.trim().strip_prefix("hash: \"blake3:"))
        .and_then(|value| value.strip_suffix('"'))
        .expect("package.lock has no BLAKE3 package hash");
    // Blood stores packages outside the workspace. The frozen lock
    // identifies immutable contents; pkg fetch and check verify availability.
    assert_eq!(locked_hash.len(), 64, "invalid Blood package digest");

    let status = Command::new(&blood)
        .args(["build", "engine.main", "--emit", "cdylib", "-o"])
        .arg(&lib_path)
        .arg("--frozen")
        .current_dir(&engine_dir)
        .status()
        .expect("failed to run the pinned Blood compiler");
    if !status.success() {
        panic!("blood build failed for the native engine library");
    }

    println!("cargo:rustc-link-search=native={}", out_dir.display());
    println!("cargo:rustc-link-lib=dylib=hem_engine");
    // Relocatable lookup next to the built binary (release/hem -> ../engine-native,
    // deps/test binaries -> ../../engine-native), with the absolute build dir as fallback.
    if target_os == "macos" {
        println!("cargo:rustc-link-arg=-Wl,-rpath,@loader_path/../engine-native");
        println!("cargo:rustc-link-arg=-Wl,-rpath,@loader_path/../../engine-native");
    } else {
        println!("cargo:rustc-link-arg=-Wl,-rpath,$ORIGIN/../engine-native");
        println!("cargo:rustc-link-arg=-Wl,-rpath,$ORIGIN/../../engine-native");
    }
    println!("cargo:rustc-link-arg=-Wl,-rpath,{}", out_dir.display());
}

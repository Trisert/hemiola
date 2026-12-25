use std::env;
use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::process::Command;

fn blood_executable() -> PathBuf {
    let path = env::var_os("PATH").expect("PATH is required to build the Blood engine");
    for dir in env::split_paths(&path) {
        let candidate = dir.join(if cfg!(windows) { "blood.exe" } else { "blood" });
        if candidate.is_file() {
            return candidate;
        }
    }
    panic!("Blood was not found on PATH (install the pinned version documented in rust/README.md)");
}

fn watch_blood_sources(dir: &Path, watched_dirs: &mut BTreeSet<PathBuf>) {
    let entries = match std::fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(_) => return,
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            // The cache root is deliberately not traversed: only the locked
            // audio package is watched below. This avoids duplicate and broad
            // watches on engine/.blood.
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
    let blood = blood_executable();
    let version = Command::new(&blood)
        .arg("--version")
        .output()
        .expect("failed to query Blood version");
    let version = String::from_utf8_lossy(&version.stdout);
    assert!(
        version.contains("0.0.22"),
        "Hemiola requires pinned Blood 0.0.22, found: {}",
        version.trim()
    );
    println!("cargo:rerun-if-changed=../engine/engine.blood");
    println!("cargo:rerun-if-changed=../engine/package.blood");
    println!("cargo:rerun-if-changed=../engine/package.lock");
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

    // Keep pkg fetch/check from silently rewriting the lock. A frozen build must
    // use exactly the revision and content hash reviewed into package.lock.
    let lock_path = engine_dir.join("package.lock");
    let lock_before = std::fs::read(&lock_path).expect("read engine/package.lock");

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
    // as well as edits), excluding .blood cache internals. Then watch only the
    // exact package directory selected by the lock; no duplicate cache traversal.
    let mut watched_dirs = BTreeSet::new();
    watch_blood_sources(&engine_dir, &mut watched_dirs);
    for dir in watched_dirs {
        println!("cargo:rerun-if-changed={}", dir.display());
    }
    let lock_text = String::from_utf8_lossy(&lock_before);
    let locked_hash = lock_text
        .lines()
        .find_map(|line| line.trim().strip_prefix("hash: \"blake3:"))
        .and_then(|value| value.strip_suffix('"'))
        .expect("package.lock has no BLAKE3 package hash");
    let package_sources = engine_dir
        .join(".blood/pkgs")
        .join(locked_hash);
    assert!(
        package_sources.is_dir(),
        "Blood did not materialize locked package sources at {}",
        package_sources.display()
    );
    println!("cargo:rerun-if-changed={}", package_sources.display());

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

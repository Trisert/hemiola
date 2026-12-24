use std::env;
use std::path::PathBuf;
use std::process::Command;

fn main() {
    let manifest = PathBuf::from(env::var("CARGO_MANIFEST_DIR").unwrap());
    let engine_dir = manifest.join("../engine");
    println!("cargo:rerun-if-changed=../engine/engine.blood");
    println!("cargo:rerun-if-changed=../engine/package.blood");
    println!("cargo:rerun-if-changed=guest/strudel-guest.js");
    println!("cargo:rerun-if-changed=src/converter.js");

    let target_os = env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    let out_dir = manifest.join("target/engine-native");
    std::fs::create_dir_all(&out_dir).expect("create engine-native dir");
    let lib_file = if target_os == "macos" { "libhem_engine.dylib" } else { "libhem_engine.so" };
    let lib_path = out_dir.join(lib_file);

    // Fetch the locked Blood package if missing; ignore failure when already cached.
    let _ = Command::new("blood").args(["pkg", "fetch"]).current_dir(&engine_dir).status();
    let status = Command::new("blood")
        .args(["build", "engine.main", "--emit", "cdylib", "-o"])
        .arg(&lib_path)
        .current_dir(&engine_dir)
        .status()
        .expect("failed to run `blood` (install Blood 0.0.19+ to build the native engine)");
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

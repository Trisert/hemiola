//! PsychoScript + Strudel song compilation (Rust `psychoscript` crate).
use psychoscript::{Diagnostic, Limits, Runtime};
use serde_json::Value;

pub const GUEST_LIB: &str = include_str!("../guest/strudel-guest.js");
pub const CONVERTER: &str = include_str!("converter.js");

pub fn diag_string(d: &Diagnostic) -> String {
    match d.location {
        Some((line, col)) => format!("{}: {}\n    at <program>:{}:{}", d.kind, d.message_lossy(), line, col),
        None => format!("{}: {}", d.kind, d.message_lossy()),
    }
}

/// Compile and run a PsychoScript + Strudel song script; returns Song JSON (title/tempo/durationSec/events).
pub fn compile_song(source: &str) -> Result<Value, String> {
    if source.trim().is_empty() {
        return Err("empty song script".into());
    }
    let program = format!("{GUEST_LIB}\n{source}\n{CONVERTER}");
    let runtime = Runtime::make().limits(Limits {
        timeout_ms: Some(8000),
        max_output_bytes: Some(2_000_000),
        max_source_bytes: Some(4_000_000),
        ..Default::default()
    });
    let outcome = runtime.execute(program.as_str());
    let value = match outcome.json() {
        Ok(v) => v,
        Err(d) => return Err(diag_string(&d)),
    };
    if value.get("events").and_then(Value::as_array).is_none() {
        return Err("song script did not return a Song object".into());
    }
    Ok(value)
}

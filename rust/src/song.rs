//! PsychoScript + Strudel song compilation (Rust `psychoscript` crate).
use psychoscript::{Diagnostic, Limits, Runtime};
use serde_json::Value;

pub const GUEST_LIB: &str = include_str!("../guest/strudel-guest.js");
pub const CONVERTER: &str = include_str!("converter.js");

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompileError {
    pub kind: String,
    pub message: String,
    /// User-script location as (line, column), 1-based; None when outside the user source.
    pub location: Option<(u32, u32)>,
}

/// Number of source lines prepended before the user's script (guest lib + separator newline).
fn user_line_offset() -> u32 {
    GUEST_LIB.matches('\n').count() as u32 + 1
}

fn user_line_count(source: &str) -> u32 {
    source.split('\n').count() as u32
}

fn map_line(line: u32, offset: u32, line_count: u32) -> Option<u32> {
    if line > offset && line <= offset + line_count {
        Some(line - offset)
    } else {
        None
    }
}

/// Replace `<program>:line:col` references and snippet line numbers with user script lines.
fn map_message(raw: &str, offset: u32, line_count: u32) -> String {
    let mut out = String::with_capacity(raw.len());
    let bytes = raw.as_bytes();
    let needle = b"<program>:";
    let mut i = 0;
    while i < bytes.len() {
        if raw[i..].starts_with("<program>:") {
            let mut j = i + needle.len();
            let ls = j;
            while j < bytes.len() && bytes[j].is_ascii_digit() { j += 1; }
            let line: Option<u32> = raw[ls..j].parse().ok();
            let mut mapped = None;
            if line.is_some() && j < bytes.len() && bytes[j] == b':' {
                let cs = j + 1;
                let mut k = cs;
                while k < bytes.len() && bytes[k].is_ascii_digit() { k += 1; }
                if k > cs {
                    if let Some(ul) = line.and_then(|l| map_line(l, offset, line_count)) {
                        let col = &raw[cs..k];
                        out.push_str(&format!("song.js:{ul}:{col}"));
                        mapped = Some(k);
                    }
                }
            }
            if let Some(end) = mapped {
                i = end;
                continue;
            }
        }
        let ch = raw[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }

    // Rewrite snippet prefixes such as "  7802 | code" / "> 7803 | code".
    let mut result = String::with_capacity(out.len());
    for (idx, line) in out.split('\n').enumerate() {
        if idx > 0 { result.push('\n'); }
        if let Some(pipe) = line.find('|') {
            let prefix = &line[..pipe];
            let trimmed = prefix.trim();
            let after_gt = trimmed.strip_prefix('>').unwrap_or(trimmed).trim();
            if !after_gt.is_empty() && after_gt.chars().all(|c| c.is_ascii_digit()) {
                if let Ok(num) = after_gt.parse::<u32>() {
                    if let Some(ul) = map_line(num, offset, line_count) {
                        if let Some(num_start) = prefix.find(after_gt) {
                            let mut new_line = String::new();
                            new_line.push_str(&prefix[..num_start]);
                            new_line.push_str(&ul.to_string());
                            new_line.push_str(&line[num_start + after_gt.len()..]);
                            result.push_str(&new_line);
                            continue;
                        }
                    }
                }
            }
        }
        result.push_str(line);
    }
    result
}

fn detailed_from_diag(d: &Diagnostic, source: &str) -> CompileError {
    let offset = user_line_offset();
    let lines = user_line_count(source);
    let location = d
        .location
        .and_then(|(line, col)| map_line(line, offset, lines).map(|l| (l, col)));
    let raw = d.message_lossy();
    let mut message = map_message(&raw, offset, lines);
    if raw.contains("has already been declared") {
        message.push_str("\nHint: this identifier likely clashes with a Strudel export in the guest scope (e.g. signal); rename the variable.");
    }
    CompileError {
        kind: d.kind.to_string(),
        message,
        location,
    }
}

pub fn compile_song_detailed(source: &str) -> Result<Value, CompileError> {
    if source.trim().is_empty() {
        return Err(CompileError {
            kind: "ExecutionFailure".into(),
            message: "empty song script".into(),
            location: None,
        });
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
        Err(d) => return Err(detailed_from_diag(&d, source)),
    };
    if value.get("events").and_then(Value::as_array).is_none() {
        return Err(CompileError {
            kind: "ExecutionFailure".into(),
            message: "song script did not return a Song object".into(),
            location: None,
        });
    }
    Ok(value)
}

/// Compile and run a PsychoScript + Strudel song script; returns Song JSON (title/tempo/durationSec/events).
pub fn compile_song(source: &str) -> Result<Value, String> {
    compile_song_detailed(source).map_err(|e| e.message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn syntax_error_maps_to_user_line_and_kind() {
        let src = "const title = 'x'\nconst tempo = 120\nconst durationSec = 1\nconst tracks = []\nthis is not valid\n";
        let err = compile_song_detailed(src).unwrap_err();
        assert_eq!(err.kind, "ParseError");
        assert_eq!(err.location.map(|(l, _)| l), Some(5));
        assert!(!err.message.contains("<program>:780"));
        assert!(err.message.contains("song.js:5:"));
    }

    #[test]
    fn collision_error_has_rename_hint() {
        let src = "const title = 'T'\nconst tempo = 120\nconst durationSec = 1\nconst signal = 1\nconst tracks = []\n";
        let err = compile_song_detailed(src).unwrap_err();
        assert_eq!(err.kind, "ParseError");
        assert!(err.message.contains("has already been declared"));
        assert!(err.message.contains("rename the variable"));
    }

    #[test]
    fn runtime_error_maps_to_user_line_and_kind() {
        let src = "const title = 'x'\nconst tempo = 120\nconst durationSec = 1\nconst tracks = []\nthrow new Error('boom-check')\n";
        let err = compile_song_detailed(src).unwrap_err();
        assert_eq!(err.kind, "ExecutionFailure");
        assert_eq!(err.location.map(|(l, _)| l), Some(5));
        assert!(err.message.contains("boom-check"));
        assert!(err.message.contains("song.js:5:"));
    }
}

//! PsychoScript + Strudel song compilation (Rust `psychoscript` crate).
use psychoscript::{Diagnostic, Limits, Runtime};
use serde_json::Value;

pub const GUEST_LIB: &str = concat!(
    include_str!("../guest/strudel-guest.js"),
    "\nconst __sb_builtinArc = Pattern.prototype.queryArc;\n"
);
pub const CONVERTER: &str = include_str!("converter.js");
pub const DAW_GUEST: &str = include_str!("../guest/daw-guest.js");
pub const DAW_LIB: &str = include_str!("../../shared/daw.js");

const DAW_EPILOGUE: &str = "if (!daw.hasProject()) { throw new Error('v2 project script must call daw.project(...)'); }\nreturn daw.toIR();";

/// v2 scripts opt in with a `// @hemiola 2` directive or by using `daw.project(...)`.
pub fn is_v2_source(source: &str) -> bool {
    source.lines().any(|l| l.trim() == "// @hemiola 2") || source.lines()
        .map(|l| l.split_once("//").map_or(l, |(code, _)| code))
        .any(|l| l.contains("daw.project("))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompileError {
    pub kind: String,
    pub message: String,
    /// User-script location as (line, column), 1-based; None when outside the user source.
    pub location: Option<(u32, u32)>,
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

fn detailed_from_diag(d: &Diagnostic, source: &str, offset: u32, v2: bool) -> CompileError {
    let lines = user_line_count(source);
    let location = d
        .location
        .and_then(|(line, col)| map_line(line, offset, lines).map(|l| (l, col)));
    let raw = d.message_lossy();
    let mut message = map_message(&raw, offset, lines);
    if raw.contains("has already been declared") {
        if v2 {
            message.push_str("\nHint: this identifier is already declared (in v2 only daw/strudel/music are reserved globals; check earlier top-level declarations).");
        } else {
            message.push_str("\nHint: this identifier likely clashes with a Strudel export in the guest scope (e.g. signal); rename the variable.");
        }
    }
    CompileError {
        kind: d.kind.to_string(),
        message,
        location,
    }
}

fn run_guest(prefix: &str, source: &str, epilogue: &str, v2: bool) -> Result<Value, CompileError> {
    const MAX_USER_SOURCE_BYTES: usize = 1_000_000;
    if source.len() > MAX_USER_SOURCE_BYTES {
        return Err(CompileError { kind: "LimitExceeded".into(),
            message: format!("song source exceeds {MAX_USER_SOURCE_BYTES} byte limit"), location: None });
    }
    let offset = prefix.matches('\n').count() as u32;
    let program = format!("{prefix}{source}\n{epilogue}");
    let runtime = Runtime::make().limits(guest_limits());
    let outcome = runtime.execute(program.as_str());
    outcome.json().map_err(|d| detailed_from_diag(&d, source, offset, v2))
}

fn guest_limits() -> Limits {
    Limits {
        timeout_ms: Some(8000),
        max_output_bytes: Some(4_000_000),
        max_source_bytes: Some(4_000_000),
        ..Default::default()
    }
}

fn v2_prefix() -> String {
    format!("{DAW_GUEST}\n{DAW_LIB}\nconst daw = createDaw();\n")
}

/// Execute a v2 DAW script and return its raw ProjectIR JSON (no Rust-side validation yet).
pub fn compile_project_ir(source: &str) -> Result<Value, CompileError> {
    if source.trim().is_empty() {
        return Err(CompileError { kind: "ExecutionFailure".into(), message: "empty project script".into(), location: None });
    }
    if !is_v2_source(source) {
        return Err(CompileError {
            kind: "ExecutionFailure".into(),
            message: "not a v2 ProjectIR script (missing daw.project(...) or // @hemiola 2)".into(),
            location: None,
        });
    }
    let prefix = v2_prefix();
    let value = run_guest(&prefix, source, DAW_EPILOGUE, true)?;
    if !value.is_object() {
        return Err(CompileError {
            kind: "ExecutionFailure".into(),
            message: "v2 script did not return a ProjectIR object (call daw.project(...))".into(),
            location: None,
        });
    }
    Ok(value)
}

/// Execute and validate a v2 DAW script, returning ProjectIR v1.
pub fn compile_ir_detailed(source: &str) -> Result<Value, CompileError> {
    let value = compile_project_ir(source)?;
    if let Err(issues) = crate::ir::validate(&value) {
        let message = issues.iter().map(ToString::to_string).collect::<Vec<_>>().join("\n");
        return Err(CompileError { kind: "ValidationError".into(), message, location: None });
    }
    Ok(value)
}

pub fn compile_song_detailed(source: &str) -> Result<Value, CompileError> {
    compile_session(source).map(|(song, _)| song)
}

// Keep the exact IR that produced the events, including generative choices.
pub fn compile_session(source: &str) -> Result<(Value, Option<Value>), CompileError> {
    compile_for_render(source).map(|(song, project)| (song, project.map(|(ir, _)| ir)))
}

/// Keep the validated plan only for immediate, single-shot rendering.
/// Sessions must reload external samples on subsequent renders.
pub fn compile_for_render(source: &str) -> Result<(Value, Option<(Value, Vec<u8>)>), CompileError> {
    if source.trim().is_empty() {
        return Err(CompileError {
            kind: "ExecutionFailure".into(),
            message: "empty song script".into(),
            location: None,
        });
    }
    if is_v2_source(source) {
        let ir = compile_ir_detailed(source)?;
        let packed = crate::render_plan::pack_project(&ir).map_err(|message| CompileError {
            kind: "RenderPlanError".into(), message, location: None,
        })?;
        return crate::bridge::ir_to_song(&ir).map(|song| (song, Some((ir, packed)))).map_err(|e| CompileError {
            kind: "BridgeError".into(),
            message: e,
            location: None,
        });
    }
    let prefix = format!("{GUEST_LIB}\n");
    let value = run_guest(&prefix, source, CONVERTER, false)?;
    if value.get("events").and_then(Value::as_array).is_none() {
        return Err(CompileError {
            kind: "ExecutionFailure".into(),
            message: "song script did not return a Song object".into(),
            location: None,
        });
    }
    Ok((value, None))
}

/// Compile and run a PsychoScript + Strudel song script; returns Song JSON (title/tempo/durationSec/events).
pub fn compile_song(source: &str) -> Result<Value, String> {
    compile_song_detailed(source).map_err(|e| e.message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn custom_queries_keep_numeric_fractional_bounds() {
        let src = r#"
const title = 'custom'
const tempo = 100
const durationSec = 8
const custom = (start, end) => {
  if (start !== 0 || end !== 8 / 2.4) throw new Error('non-numeric endpoint')
  return []
}
const altered = note('c4')
altered.queryArc = custom
const tracks = [{pat: {queryArc: custom}}, {pat: altered}]
"#;
        assert_eq!(compile_song(src).unwrap()["events"], serde_json::json!([]));
    }

    #[test]
    #[ignore = "release only: original Fraction search exceeds the debug VM budget"]
    fn fractional_boundary_parity() {
        let original = CONVERTER.replace("__sb_endpoint(__sb_tr.pat)", "__sb_cycles");
        assert_ne!(original, CONVERTER);
        for duration in ["7.999999999999999", "8", "8.000000000000002"] {
            let source = format!("const title='edge'; const tempo=100; const durationSec={duration}; const tracks=[{{pat:note('c4 d4 e4')}}];");
            let reference = run_guest(&format!("{GUEST_LIB}\n"), &source, &original, false).unwrap();
            let result = compile_song(&source).unwrap();
            assert_eq!(reference, result);
            assert_eq!(crate::engine::render_song(&reference).unwrap().pcm,
                       crate::engine::render_song(&result).unwrap().pcm);
        }
    }

    #[test]
    #[ignore = "opt-in timing comparison for the full demo and rollback control"]
    fn profile_rollback_guests() {
        use std::time::Instant;
        // Linux reports running and runnable-but-waiting time in nanoseconds.
        fn sched() -> Option<(u64, u64)> {
            let text = std::fs::read_to_string("/proc/thread-self/schedstat").ok()?;
            let mut fields = text.split_whitespace();
            Some((fields.next()?.parse().ok()?, fields.next()?.parse().ok()?))
        }
        let mut failed = false;
        let demo = include_str!("../../runtime/examples/demo-song.js");
        // Diagnostic for this fixed eight-second fixture only. Keep numeric
        // clipping unchanged and bypass only the float-to-fraction search.
        let exact = CONVERTER.replace(
            "queryArc(0, __sb_endpoint(__sb_tr.pat))",
            "queryArc(0, Fraction(tempo === 100 ? '10/3' : '4'))",
        );
        assert_ne!(exact, CONVERTER);
        let mut baseline = std::collections::BTreeMap::new();
        for (name, source, events) in [
            ("control", include_str!("../../tests/issue-33/one-note.js"), 1),
            ("demo", demo, 124),
            ("fraction", demo, 0),
            ("exact", demo, 124),
        ] {
            for tempo in [120, 100] {
                let src = source.replace("const tempo = 120", &format!("const tempo = {tempo}"));
                let converter = match name {
                    "fraction" => "return Fraction(durationSec / ((60 / tempo) * 4)).toString();",
                    "exact" => &exact,
                    _ => CONVERTER,
                };
                let program = format!("{GUEST_LIB}\n{src}\n{converter}");
                let runtime = Runtime::make().limits(guest_limits());
                let start = Instant::now();
                let compiled = runtime.compile(&program).unwrap_or_else(|_| panic!("compile {name}"));
                let compile = start.elapsed();
                let before = sched();
                let start = Instant::now();
                let outcome = runtime.execute(&compiled);
                let elapsed = start.elapsed();
                let cpu_wait_ms = before.zip(sched()).map(|((a, b), (c, d))| {
                    (c.saturating_sub(a) / 1_000_000, d.saturating_sub(b) / 1_000_000)
                });
                eprintln!("{name} tempo={tempo} compile={compile:?} execute={elapsed:?} cpu_wait_ms={cpu_wait_ms:?}");
                match outcome.json() {
                    Ok(value) if name == "fraction" => eprintln!("cycles={value}"),
                    Ok(song) => {
                        assert_eq!(song["tempo"], tempo);
                        let pcm = crate::engine::render_song(&song).unwrap().pcm;
                        let mut hash = blake3::Hasher::new();
                        for sample in pcm {
                            hash.update(&sample.to_le_bytes());
                        }
                        let digest = hash.finalize();
                        eprintln!("events={} pcm={digest}", song["events"].as_array().unwrap().len());
                        if name == "demo" {
                            baseline.insert(tempo, (song.clone(), digest));
                        } else if name == "exact" && let Some((original, pcm)) = baseline.get(&tempo) {
                            assert_eq!(&song, original);
                            assert_eq!(&digest, pcm);
                        }
                        if tempo == 120 { assert_eq!(song["events"].as_array().unwrap().len(), events); }
                    }
                    Err(d) => {
                        eprintln!("{}: {}", d.kind, d.message_lossy());
                        failed = true;
                    }
                }
            }
        }
        assert!(!failed, "guest profiling encountered an execution error");
    }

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
    fn v2_daw_script_compiles_to_ir_and_song() {
        let src = r#"
// @hemiola 2
const signal = 42
const stack = 'no collision'
const proj = daw.project({ title: 'V2 Test', tempo: 120, bars: 2 })
proj.send('echo', { type: 'delay', timeBeats: 0.75, feedback: 0.3 })
proj.channel('bass', { synth: 'pluck', gainDb: -6, cutoff: 1200, groove: { swing: 0.2, humanize: 0.004 } })
proj.channel('kick', { synth: 'kick', gainDb: -3 })
const beats = proj.pattern('beats', { bars: 1 })
  .steps('kick', 'x...x...x...x...')
const line = proj.pattern('line', { bars: 1 })
  .notes('bass', [
    { beat: 0, dur: 0.5, note: 'c2', vel: 0.9 },
    { beat: 1, dur: 0.5, note: 'eb2', vel: 0.7 },
  ])
const arp = proj.pattern('arp', { bars: 1 })
  .fromStrudel('bass', strudel.note('c4 e4 g4').gain(0.5))
proj.clip(beats, { bar: 0, repeat: 2 })
proj.clip(line, { bar: 0, repeat: 2 })
proj.clip(arp, { bar: 1, repeat: 1, transpose: 12 })
proj.automate('bass.cutoff', [{ bar: 1, val: 3000, curve: 'exp' }])
"#;
        let ir = compile_ir_detailed(src).unwrap();
        assert_eq!(ir["irVersion"], 1);
        assert_eq!(ir["meta"]["title"], "V2 Test");
        assert_eq!(ir["patterns"]["beats"]["notes"].as_array().unwrap().len(), 4);
        assert_eq!(ir["patterns"]["arp"]["notes"].as_array().unwrap().len(), 3);
        let song = compile_song_detailed(src).unwrap();
        assert_eq!(song["title"], "V2 Test");
        assert_eq!(song["tempo"], 120.0);
        let events = song["events"].as_array().unwrap();
        // 2 bars: beats 4*2=8, line 2*2=4, arp 3 = 15
        assert_eq!(events.len(), 15, "events: {events:?}");
        assert!(events.iter().any(|e| e["track"] == "bass" && e["cutoff"] == 1200.0));
        assert!(events.iter().all(|e| e["start"].as_f64().unwrap() < 4.0));
    }

    #[test]
    fn existing_v2_headless_example_compiles_to_ir() {
        let src = include_str!("../../examples/v2-headless.js");
        let ir = compile_ir_detailed(src).unwrap();
        assert_eq!(ir["channels"].as_array().unwrap().len(), 5);
        assert_eq!(ir["automation"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn v2_detection_ignores_comment_only_call() {
        assert!(!is_v2_source("// example: daw.project({})\nconst x = 1"));
        assert!(is_v2_source("// @hemiola 2\nconst x = 1"));
    }

    #[test]
    fn v2_compile_error_maps_user_line() {
        let src = "// @hemiola 2\nconst proj = daw.project({ title: 'T', tempo: 120, bars: 1 })\nthis is broken\n";
        let err = compile_ir_detailed(src).unwrap_err();
        assert_eq!(err.kind, "ParseError");
        assert_eq!(err.location.map(|(l, _)| l), Some(3));
    }

    #[test]
    fn v2_signal_is_free_and_validation_reports_path() {
        let ok_src = "// @hemiola 2\nconst signal = 1\nconst proj = daw.project({ title: 'T', tempo: 120, bars: 1 })\n";
        assert!(compile_ir_detailed(ok_src).is_ok());
        let bad_src = "// @hemiola 2\nconst proj = daw.project({ title: 'T', tempo: 120, bars: 1 })\nproj.channel('a', { bus: 'nope' })\n";
        let err = compile_ir_detailed(bad_src).unwrap_err();
        assert_eq!(err.kind, "ExecutionFailure");
        assert!(err.message.to_lowercase().contains("bus"), "{}", err.message);
        // Rust-side validation errors also carry precise paths when an IR bypasses DSL checks.
        let bad_ir = serde_json::json!({
            "irVersion": 1,
            "meta": {"title":"T","tempo":120,"timeSig":[4,4],"bars":1,"durationSec":2.0,"swing":0},
            "mixer": {"master":{"gainDb":0,"ceilingDb":-1},"sends":[],"buses":[]},
            "channels": [{"id":"a","bus":"nope","gainDb":0,"pan":0,"sends":{}}],
            "patterns": {}, "playlist": [], "automation": []
        });
        let issues = crate::ir::validate(&bad_ir).unwrap_err();
        assert!(issues.iter().any(|i| i.path == "channels[0].bus"), "{issues:?}");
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

// Benchmark-only: read exactly the same guest files as `hem-blood render`.
use hemiola::{engine, ir, render_plan};
use psychoscript::{Limits, Runtime};
use std::{env, fs, path::Path};

fn main() {
    let src = fs::read_to_string(env::args().nth(2).unwrap()).unwrap();
    assert!(!src.is_empty() && src.len() <= 1_000_000);
    let direct = src.trim_start().lines().next() == Some("// @hemiola 2 daw-only");
    let prefix = fs::read_to_string(if direct { "daw-only.js" } else { "daw.js" }).unwrap();
    let program = format!("{prefix}\n{src}\nreturn daw.toIR();");
    let rt = Runtime::make().limits(Limits {
        timeout_ms: Some(8000),
        max_output_bytes: Some(4_000_000),
        max_source_bytes: Some(4_000_000),
        ..Default::default()
    });
    let value = rt.execute(program.as_str()).json().unwrap();
    ir::validate(&value).unwrap();
    let plan = render_plan::pack_project(&value).unwrap();
    let audio = engine::render_packed(&plan, -1).unwrap();
    engine::write_wav_channels(Path::new("render.wav"), &audio.pcm, audio.sr, audio.channels).unwrap();
}

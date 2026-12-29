use crate::{analyze, instruments, render_plan, song};
use serde_json::{Value, json};
use std::path::Path;

pub fn info() -> Value {
    json!({"hostVersion":env!("CARGO_PKG_VERSION"),"protocol":1,
           "backend":"Blood","bloodVersion":"0.0.23","dspVersion":"2.10.0","hmp2":[1,2],
           "sampleRoot":render_plan::sample_root(),"sampler":"PCM16 WAV, HSP1, SF2, SFZ, convolution",
           "projectChannels":2,"legacyChannels":1,"expression":true,"incrementalSamples":true,"catalogVersion":2,"nativeUpdater":true,
           "phasePreserving":render_plan::phase_preserving_info()})
}

pub fn compatible(ping: &Value) -> bool {
    ping["pong"] == true && ping["engine"] == info()
}

fn validate(source: &str, strict: bool) -> Result<Value, String> {
    let (_, ir) = song::compile_session(source).map_err(|e| e.message)?;
    let caps = ir
        .as_ref()
        .map(render_plan::capabilities)
        .unwrap_or(Value::Null);
    if strict && caps["ignored"].as_array().is_some_and(|v| !v.is_empty()) {
        return Err(format!("Unsupported controls: {}", caps["ignored"]));
    }
    let mut out = json!({"ok":true,"format":"v2","capabilities":caps});
    if let Some(ref ir_val) = ir {
        let warns: Vec<Value> = crate::ir::warnings(ir_val)
            .into_iter()
            .map(|i| json!({"kind": "Warning", "path": i.path, "message": i.message}))
            .collect();
        if !warns.is_empty() {
            out["warnings"] = json!(warns);
        }
    }
    Ok(out)
}

pub fn local(name: &str, args: &Value) -> Option<Result<Value, String>> {
    let text = |key: &str| {
        args[key]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| format!("missing required argument: {key}"))
    };
    Some(match name {
        "engine_info" => Ok(info()),
        "engine_update_check" => crate::update::run("check"),
        "engine_update" => match (args["confirm"].as_bool(), args["action"].as_str()) {
            (Some(true), Some(action @ ("apply" | "rollback"))) => crate::update::run(action),
            _ => Err(
                "Explicit update request required: action apply or rollback and confirm:true"
                    .into(),
            ),
        },
        "soundfont_list" => text("file").and_then(render_plan::sampler::sf2::list),
        "instrument_list" => Ok(instruments::list()),
        "instrument_describe" => text("name").and_then(instruments::describe),
        "song_analyze" => text("path").and_then(|p| {
            let path = Path::new(p);
            if !path.is_file() {
                return Err("Expected a regular PCM16 WAV file".into());
            }
            analyze::analyze_wav(path)
        }),
        "song_validate" => text("source").and_then(|s| validate(s, args["strict"] == true)),
        _ => return None,
    })
}

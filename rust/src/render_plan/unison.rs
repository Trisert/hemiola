//! Expand optional `params.unison` on VA saw channels before `RenderPlan::from_ir`.
use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};

const MAX_CHANNELS: usize = 256;
const MIN_VOICES: u64 = 2;
const MAX_VOICES: u64 = 9;
const MAX_DETUNE_CENTS: f64 = 100.0;
const MAX_SPREAD: f64 = 1.0;
const MAX_TUNE_SEMITONES: f64 = 24.0;
const MAX_LINEAR_GAIN: f64 = 2.0;
const MAX_NOTES: usize = 65_536;
const MAX_AUTOMATION_LANES: usize = 65_536;
const MAX_AUTOMATION_POINTS: usize = 65_536;

#[derive(Clone, Copy, Debug)]
struct UnisonSpec {
    voices: usize,
    detune_cents: f64,
    spread: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum AutoKind {
    Copy,
    Pan,
    GainLinear,
    GainDb { retarget_to_db: bool },
}

struct UnisonPlan {
    src_idx: usize,
    src_id: String,
    clone_ids: Vec<String>,
    voices: usize,
    gain_scale: f64,
    gain_delta_db: f64,
    base_gain_db: f64,
    base_pan: f64,
    base_tune: f64,
    detune_cents: f64,
    spread: f64,
}

struct AutoEntryPlan {
    plan_idx: usize,
    kind: AutoKind,
    suffix: String,
}

fn db_to_lin(db: f64) -> f64 {
    10.0_f64.powf(db / 20.0)
}

fn clean_zero(x: f64) -> f64 {
    if x == 0.0 { 0.0 } else { x }
}

fn voice_pos(voice: usize, voices: usize) -> f64 {
    debug_assert!(voices >= 2 && voice < voices);
    let half = (voices - 1) as f64;
    clean_zero(((2 * voice) as f64 - half) / half)
}

fn parse_unison(val: &Value, ch_idx: usize) -> Result<UnisonSpec, String> {
    let m = val
        .as_object()
        .ok_or_else(|| format!("channels[{ch_idx}].params.unison must be an object"))?;
    for key in m.keys() {
        if !matches!(key.as_str(), "voices" | "detuneCents" | "spread") {
            return Err(format!(
                "channels[{ch_idx}].params.unison has unknown field \"{key}\""
            ));
        }
    }
    let voices_val = m
        .get("voices")
        .ok_or_else(|| format!("channels[{ch_idx}].params.unison.voices is required"))?;
    let voices_u64 = voices_val
        .as_u64()
        .ok_or_else(|| format!("channels[{ch_idx}].params.unison.voices must be an integer"))?;
    if !(MIN_VOICES..=MAX_VOICES).contains(&voices_u64) {
        return Err(format!(
            "channels[{ch_idx}].params.unison.voices must be in {MIN_VOICES}..={MAX_VOICES}"
        ));
    }
    let finite_range = |key: &str, hi: f64| -> Result<f64, String> {
        let v = m
            .get(key)
            .ok_or_else(|| format!("channels[{ch_idx}].params.unison.{key} is required"))?;
        let x = v.as_f64().filter(|n| n.is_finite()).ok_or_else(|| {
            format!("channels[{ch_idx}].params.unison.{key} must be a finite number")
        })?;
        if !(0.0..=hi).contains(&x) {
            return Err(format!(
                "channels[{ch_idx}].params.unison.{key} must be in 0..={hi}"
            ));
        }
        Ok(x)
    };
    let detune_cents = finite_range("detuneCents", MAX_DETUNE_CENTS)?;
    let spread = finite_range("spread", MAX_SPREAD)?;
    Ok(UnisonSpec {
        voices: voices_u64 as usize,
        detune_cents,
        spread,
    })
}

/// Only presets whose Blood VA voice uses `OscShape.Saw` (engine_id == 4):
/// index 5 (`acid_bass`) and index 7 (`va_pad`).
/// Preset 4 (`sub_bass`) is Triangle and preset 6 (`lead`) is Pulse.
fn va_saw_preset_id(ch: &Map<String, Value>, ch_idx: usize) -> Result<u16, String> {
    let parse_one = |raw: &str| -> Result<u16, String> {
        let norm = raw.trim().to_ascii_lowercase().replace('-', "_");
        match norm.as_str() {
            "acid_bass" | "acid" => Ok(5),
            "va_pad" | "analog_pad" => Ok(7),
            _ => Err(format!(
                "channels[{ch_idx}].params.unison requires a VA saw preset (acid_bass [5] or va_pad [7]), got \"{raw}\""
            )),
        }
    };
    let mut resolved: Option<u16> = None;
    for key in ["preset", "synth"] {
        match ch.get(key) {
            None | Some(Value::Null) => {}
            Some(val) => {
                let s = val
                    .as_str()
                    .filter(|s| !s.trim().is_empty())
                    .ok_or_else(|| {
                        format!("channels[{ch_idx}].{key} must be a non-empty string")
                    })?;
                let id = parse_one(s)?;
                if let Some(prev) = resolved {
                    if prev != id {
                        return Err(format!(
                            "channels[{ch_idx}] has conflicting preset/synth values"
                        ));
                    }
                }
                resolved = Some(id);
            }
        }
    }
    resolved.ok_or_else(|| {
        format!("channels[{ch_idx}].params.unison requires a VA saw preset (acid_bass [5] or va_pad [7])")
    })
}

fn read_opt_finite(val: Option<&Value>, def: f64, label: &str) -> Result<f64, String> {
    match val {
        None | Some(Value::Null) => Ok(def),
        Some(v) => v
            .as_f64()
            .filter(|n| n.is_finite())
            .ok_or_else(|| format!("{label} must be a finite number")),
    }
}

fn read_base_tune(
    ch: &Map<String, Value>,
    params: &Map<String, Value>,
    ch_idx: usize,
) -> Result<f64, String> {
    let sources: [(&str, Option<&Value>); 4] = [
        ("params.tuneSemitones", params.get("tuneSemitones")),
        ("params.tune", params.get("tune")),
        ("tuneSemitones", ch.get("tuneSemitones")),
        ("tune", ch.get("tune")),
    ];
    let mut found: Option<(&str, f64)> = None;
    for (label, val) in sources {
        match val {
            None | Some(Value::Null) => {}
            Some(v) => {
                let x = v
                    .as_f64()
                    .filter(|n| n.is_finite())
                    .ok_or_else(|| format!("channels[{ch_idx}].{label} must be a finite number"))?;
                if !(-MAX_TUNE_SEMITONES..=MAX_TUNE_SEMITONES).contains(&x) {
                    return Err(format!(
                        "channels[{ch_idx}].{label} exceeds HMP2 -{MAX_TUNE_SEMITONES}..{MAX_TUNE_SEMITONES} semitones"
                    ));
                }
                if let Some((prev_label, prev)) = found {
                    if (prev - x).abs() > 1e-12 {
                        return Err(format!(
                            "channels[{ch_idx}] has conflicting {prev_label} and {label}"
                        ));
                    }
                } else {
                    found = Some((label, x));
                }
            }
        }
    }
    Ok(found.map_or(0.0, |(_, x)| x))
}

fn alloc_clone_id(base: &str, voice_num: usize, reserved: &mut BTreeSet<String>) -> String {
    let mut candidate = format!("{base}__u{voice_num}");
    if reserved.insert(candidate.clone()) {
        return candidate;
    }
    let mut suffix: usize = 2;
    loop {
        candidate = format!("{base}__u{voice_num}_{suffix}");
        if reserved.insert(candidate.clone()) {
            return candidate;
        }
        suffix += 1;
    }
}

fn is_supported_auto_suffix(rest: &str, send_ids: &BTreeSet<String>) -> bool {
    if matches!(
        rest,
        "cutoff"
            | "cutoffHz"
            | "cutoff_hz"
            | "resonance"
            | "res"
            | "brightness"
            | "space"
            | "punch"
            | "drive"
            | "send_reverb"
            | "sends.reverb"
            | "send.reverb"
            | "send_delay"
            | "sends.delay"
            | "send.delay"
            | "send_chorus"
            | "sends.chorus"
            | "send.chorus"
    ) {
        return true;
    }
    if let Some(send_id) = rest
        .strip_prefix("sends.")
        .or_else(|| rest.strip_prefix("send."))
    {
        return send_ids.contains(send_id);
    }
    false
}

fn validate_gain_lin(lin: f64, label: &str) -> Result<(), String> {
    if !lin.is_finite() || !(0.0..=MAX_LINEAR_GAIN).contains(&lin) {
        return Err(format!(
            "{label} converts outside HMP2 0..{MAX_LINEAR_GAIN}"
        ));
    }
    Ok(())
}

pub(super) fn expand(ir: &mut Value) -> Result<(), String> {
    let root = ir.as_object().ok_or("IR must be a JSON object")?;
    let channels = match root.get("channels") {
        None | Some(Value::Null) => return Ok(()),
        Some(Value::Array(a)) => a,
        Some(_) => return Err("channels must be an array".into()),
    };

    // Fast zero-allocation exit when no channel requests unison.
    let has_any_unison = channels.iter().any(|ch| {
        ch.as_object()
            .and_then(|o| o.get("params"))
            .and_then(Value::as_object)
            .is_some_and(|p| p.contains_key("unison"))
    });
    if !has_any_unison {
        return Ok(());
    }
    if channels.len() > MAX_CHANNELS {
        return Err(format!("HMP2 requires 1..{MAX_CHANNELS} channels"));
    }

    let mut send_ids = BTreeSet::<String>::new();
    if let Some(sends) = root
        .get("mixer")
        .and_then(Value::as_object)
        .and_then(|m| m.get("sends"))
        .and_then(Value::as_array)
    {
        for send in sends {
            if let Some(id) = send.get("id").and_then(Value::as_str) {
                if !id.is_empty() {
                    send_ids.insert(id.to_string());
                }
            }
        }
    }

    let mut reserved_ids = send_ids.clone();
    let mut ch_ids_seen = BTreeSet::<String>::new();
    let mut plans = Vec::<UnisonPlan>::new();
    let mut total_channels = channels.len();

    for (i, ch_val) in channels.iter().enumerate() {
        let ch = ch_val
            .as_object()
            .ok_or_else(|| format!("channels[{i}] must be an object"))?;
        let id = ch
            .get("id")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| format!("channels[{i}].id must be a non-empty string"))?;
        if !ch_ids_seen.insert(id.to_string()) {
            return Err(format!("duplicate channel id \"{id}\""));
        }
        reserved_ids.insert(id.to_string());

        let params = match ch.get("params") {
            None | Some(Value::Null) => continue,
            Some(Value::Object(p)) => p,
            Some(_) => return Err(format!("channels[{i}].params must be an object")),
        };
        let Some(unison_val) = params.get("unison") else {
            continue;
        };

        if matches!(id, "master" | "sends") || id.contains('.') || send_ids.contains(id) {
            return Err(format!(
                "channels[{i}].id \"{id}\" is ambiguous with unison automation routing"
            ));
        }
        let spec = parse_unison(unison_val, i)?;
        let _preset_id = va_saw_preset_id(ch, i)?;
        if params.contains_key("sampler") {
            return Err(format!(
                "channels[{i}].params.unison is not supported on sampled channels"
            ));
        }
        if params.contains_key("convolution") {
            return Err(format!(
                "channels[{i}].params.unison is not supported with convolution"
            ));
        }

        let extra = spec.voices - 1;
        total_channels = total_channels
            .checked_add(extra)
            .ok_or("expanded channel count overflow")?;
        if total_channels > MAX_CHANNELS {
            return Err(format!(
                "unison expansion exceeds HMP2 limit of {MAX_CHANNELS} physical channels"
            ));
        }

        let base_gain_db =
            read_opt_finite(ch.get("gainDb"), 0.0, &format!("channels[{i}].gainDb"))?;
        validate_gain_lin(db_to_lin(base_gain_db), &format!("channels[{i}].gainDb"))?;
        let gain_scale = 1.0 / (spec.voices as f64).sqrt();
        let gain_delta_db = -10.0 * (spec.voices as f64).log10();
        validate_gain_lin(
            db_to_lin(base_gain_db + gain_delta_db),
            &format!("channels[{i}].gainDb"),
        )?;

        let base_pan = read_opt_finite(ch.get("pan"), 0.0, &format!("channels[{i}].pan"))?;
        if !(-1.0..=1.0).contains(&base_pan) {
            return Err(format!("channels[{i}].pan must be in -1..=1"));
        }
        let base_tune = read_base_tune(ch, params, i)?;
        let max_detune_semi = spec.detune_cents / 100.0;
        if !(base_tune - max_detune_semi >= -MAX_TUNE_SEMITONES
            && base_tune + max_detune_semi <= MAX_TUNE_SEMITONES)
        {
            return Err(format!(
                "channels[{i}] unison detune pushes tune outside HMP2 -{MAX_TUNE_SEMITONES}..{MAX_TUNE_SEMITONES} semitones"
            ));
        }

        plans.push(UnisonPlan {
            src_idx: i,
            src_id: id.to_string(),
            clone_ids: Vec::with_capacity(extra),
            voices: spec.voices,
            gain_scale,
            gain_delta_db,
            base_gain_db,
            base_pan,
            base_tune,
            detune_cents: spec.detune_cents,
            spread: spec.spread,
        });
    }

    // Allocate unique clone IDs after all existing channel and send IDs are reserved.
    let mut plan_by_id = BTreeMap::<String, usize>::new();
    for (pi, plan) in plans.iter_mut().enumerate() {
        for v in 1..plan.voices {
            plan.clone_ids
                .push(alloc_clone_id(&plan.src_id, v + 1, &mut reserved_ids));
        }
        plan_by_id.insert(plan.src_id.clone(), pi);
    }

    // Pre-flight patterns: validate and check total expanded note cap before mutating.
    let mut pat_projected = Vec::<(String, usize)>::new();
    let mut total_notes: usize = 0;
    match root.get("patterns") {
        None | Some(Value::Null) => {}
        Some(Value::Object(patterns)) => {
            for (pat_name, pat_val) in patterns {
                let pat = pat_val
                    .as_object()
                    .ok_or_else(|| format!("patterns.{pat_name} must be an object"))?;
                let notes = match pat.get("notes") {
                    None | Some(Value::Null) => continue,
                    Some(Value::Array(a)) => a,
                    Some(_) => return Err(format!("patterns.{pat_name}.notes must be an array")),
                };
                let mut proj: usize = 0;
                let mut touches_unison = false;
                for (ni, note) in notes.iter().enumerate() {
                    let note_obj = note.as_object().ok_or_else(|| {
                        format!("patterns.{pat_name}.notes[{ni}] must be an object")
                    })?;
                    let ch_id = note_obj.get("ch").and_then(Value::as_str).ok_or_else(|| {
                        format!("patterns.{pat_name}.notes[{ni}].ch must be a string")
                    })?;
                    let add = if let Some(&pi) = plan_by_id.get(ch_id) {
                        touches_unison = true;
                        plans[pi].voices
                    } else {
                        1
                    };
                    proj = proj
                        .checked_add(add)
                        .ok_or("expanded pattern note count overflow")?;
                    if proj > MAX_NOTES {
                        return Err(format!(
                            "unison expansion exceeds pattern note limit {MAX_NOTES}"
                        ));
                    }
                }
                total_notes = total_notes
                    .checked_add(proj)
                    .ok_or("expanded pattern note count overflow")?;
                if total_notes > MAX_NOTES {
                    return Err(format!(
                        "unison expansion exceeds pattern note limit {MAX_NOTES}"
                    ));
                }
                if touches_unison {
                    pat_projected.push((pat_name.clone(), proj));
                }
            }
        }
        Some(_) => return Err("patterns must be an object".into()),
    }

    // Pre-flight automation: validate targets/values and check lane/point caps before mutating.
    let mut auto_plans = Vec::<Option<AutoEntryPlan>>::new();
    let mut total_lanes: usize = 0;
    let mut total_points: usize = 0;
    let mut any_auto_unison = false;
    match root.get("automation") {
        None | Some(Value::Null) => {}
        Some(Value::Array(list)) => {
            auto_plans.reserve(list.len());
            for (li, lane) in list.iter().enumerate() {
                let lane_obj = lane
                    .as_object()
                    .ok_or_else(|| format!("automation[{li}] must be an object"))?;
                let target = lane_obj
                    .get("target")
                    .and_then(Value::as_str)
                    .ok_or_else(|| format!("automation[{li}].target must be a string"))?;
                let points_len = match lane_obj.get("points") {
                    None | Some(Value::Null) => 0,
                    Some(Value::Array(pts)) => pts.len(),
                    Some(_) => return Err(format!("automation[{li}].points must be an array")),
                };

                let entry = match target.split_once('.') {
                    None if plan_by_id.contains_key(target) => {
                        return Err(format!(
                            "automation[{li}].target \"{target}\" is missing a parameter suffix"
                        ));
                    }
                    Some((who, rest)) if plan_by_id.contains_key(who) => {
                        let pi = plan_by_id[who];
                        let plan = &plans[pi];
                        let pts = lane_obj
                            .get("points")
                            .and_then(Value::as_array)
                            .ok_or_else(|| format!("automation[{li}].points must be an array"))?;
                        if pts.is_empty() {
                            return Err(format!(
                                "automation[{li}].points for \"{target}\" must not be empty"
                            ));
                        }
                        let kind = match rest {
                            "gain" => {
                                let mut use_db = false;
                                for (pj, p) in pts.iter().enumerate() {
                                    let v = p
                                        .as_object()
                                        .and_then(|o| o.get("val"))
                                        .and_then(Value::as_f64)
                                        .filter(|x| x.is_finite())
                                        .ok_or_else(|| {
                                            format!("automation[{li}].points[{pj}].val must be a finite number")
                                        })?;
                                    if !(0.0..=MAX_LINEAR_GAIN).contains(&v) {
                                        use_db = true;
                                    }
                                }
                                if use_db {
                                    for (pj, p) in pts.iter().enumerate() {
                                        let v = p["val"].as_f64().unwrap();
                                        validate_gain_lin(
                                            db_to_lin(v + plan.gain_delta_db),
                                            &format!("automation[{li}].points[{pj}].val"),
                                        )?;
                                    }
                                    AutoKind::GainDb {
                                        retarget_to_db: true,
                                    }
                                } else {
                                    for (pj, p) in pts.iter().enumerate() {
                                        let v = p["val"].as_f64().unwrap();
                                        validate_gain_lin(
                                            v * plan.gain_scale,
                                            &format!("automation[{li}].points[{pj}].val"),
                                        )?;
                                    }
                                    AutoKind::GainLinear
                                }
                            }
                            "gainDb" => {
                                for (pj, p) in pts.iter().enumerate() {
                                    let v = p
                                        .as_object()
                                        .and_then(|o| o.get("val"))
                                        .and_then(Value::as_f64)
                                        .filter(|x| x.is_finite())
                                        .ok_or_else(|| {
                                            format!("automation[{li}].points[{pj}].val must be a finite number")
                                        })?;
                                    validate_gain_lin(
                                        db_to_lin(v + plan.gain_delta_db),
                                        &format!("automation[{li}].points[{pj}].val"),
                                    )?;
                                }
                                AutoKind::GainDb {
                                    retarget_to_db: false,
                                }
                            }
                            "pan" => {
                                for (pj, p) in pts.iter().enumerate() {
                                    let v = p
                                        .as_object()
                                        .and_then(|o| o.get("val"))
                                        .and_then(Value::as_f64)
                                        .filter(|x| x.is_finite())
                                        .ok_or_else(|| {
                                            format!("automation[{li}].points[{pj}].val must be a finite number")
                                        })?;
                                    if !(-1.0..=1.0).contains(&v) {
                                        return Err(format!(
                                            "automation[{li}].points[{pj}].val must be in -1..=1"
                                        ));
                                    }
                                }
                                AutoKind::Pan
                            }
                            _ if is_supported_auto_suffix(rest, &send_ids) => AutoKind::Copy,
                            _ => {
                                return Err(format!(
                                    "unsupported automation target \"{target}\" on unison channel \"{who}\""
                                ));
                            }
                        };
                        any_auto_unison = true;
                        let mult = plan.voices;
                        total_lanes = total_lanes
                            .checked_add(mult)
                            .ok_or("expanded automation lane count overflow")?;
                        let pts_add = points_len
                            .checked_mul(mult)
                            .ok_or("expanded automation point count overflow")?;
                        total_points = total_points
                            .checked_add(pts_add)
                            .ok_or("expanded automation point count overflow")?;
                        Some(AutoEntryPlan {
                            plan_idx: pi,
                            kind,
                            suffix: rest.to_string(),
                        })
                    }
                    _ => {
                        total_lanes = total_lanes
                            .checked_add(1)
                            .ok_or("expanded automation lane count overflow")?;
                        total_points = total_points
                            .checked_add(points_len)
                            .ok_or("expanded automation point count overflow")?;
                        None
                    }
                };
                if total_lanes > MAX_AUTOMATION_LANES || total_points > MAX_AUTOMATION_POINTS {
                    return Err(format!(
                        "unison expansion exceeds automation limit {MAX_AUTOMATION_POINTS}"
                    ));
                }
                auto_plans.push(entry);
            }
        }
        Some(_) => return Err("automation must be an array".into()),
    }

    // All validation and bounds checks passed; mutate IR in place.
    let extra_channels = total_channels - channels.len();
    let apply_voice = |ch_obj: &mut Map<String, Value>, plan: &UnisonPlan, voice: usize| {
        let pos = voice_pos(voice, plan.voices);
        let new_gain_db = clean_zero(plan.base_gain_db + plan.gain_delta_db);
        let new_pan = clean_zero((plan.base_pan + pos * plan.spread).clamp(-1.0, 1.0));
        let new_tune = clean_zero(plan.base_tune + pos * (plan.detune_cents / 100.0));
        ch_obj.insert("gainDb".into(), json!(new_gain_db));
        ch_obj.insert("pan".into(), json!(new_pan));
        ch_obj.remove("tune");
        ch_obj.remove("tuneSemitones");
        let params = ch_obj
            .entry("params")
            .or_insert_with(|| Value::Object(Map::new()))
            .as_object_mut()
            .expect("validated params object");
        params.remove("unison");
        params.remove("tuneSemitones");
        params.insert("tune".into(), json!(new_tune));
    };

    if let Some(chs) = ir.get_mut("channels").and_then(Value::as_array_mut) {
        let mut appended = Vec::<Value>::with_capacity(extra_channels);
        for plan in &plans {
            // Prepare clones from the original channel before modifying voice 0.
            let mut src_template = Some(chs[plan.src_idx].clone());
            for (offset, clone_id) in plan.clone_ids.iter().enumerate() {
                let mut clone_val = if offset + 1 == plan.clone_ids.len() {
                    src_template.take().expect("template present")
                } else {
                    src_template.as_ref().expect("template present").clone()
                };
                let clone_obj = clone_val.as_object_mut().expect("validated channel object");
                clone_obj.insert("id".into(), Value::String(clone_id.clone()));
                apply_voice(clone_obj, plan, offset + 1);
                appended.push(clone_val);
            }
            // Voice 0 stays at the original index with its original ID.
            let src_obj = chs[plan.src_idx]
                .as_object_mut()
                .expect("validated channel object");
            apply_voice(src_obj, plan, 0);
        }
        chs.extend(appended);
    }

    if !pat_projected.is_empty() {
        let patterns = ir
            .get_mut("patterns")
            .and_then(Value::as_object_mut)
            .expect("validated patterns object");
        for (pat_name, proj) in pat_projected {
            let notes_val = patterns
                .get_mut(&pat_name)
                .and_then(Value::as_object_mut)
                .and_then(|p| p.get_mut("notes"))
                .expect("validated pattern notes");
            let orig_notes =
                std::mem::take(notes_val.as_array_mut().expect("validated notes array"));
            let mut expanded = Vec::<Value>::with_capacity(proj);
            for note in orig_notes {
                let pi = note
                    .as_object()
                    .and_then(|o| o.get("ch"))
                    .and_then(Value::as_str)
                    .and_then(|id| plan_by_id.get(id).copied());
                if let Some(pi) = pi {
                    for clone_id in &plans[pi].clone_ids {
                        let mut dup = note.clone();
                        dup.as_object_mut()
                            .expect("validated note object")
                            .insert("ch".into(), Value::String(clone_id.clone()));
                        expanded.push(dup);
                    }
                    expanded.push(note);
                } else {
                    expanded.push(note);
                }
            }
            *notes_val = Value::Array(expanded);
        }
    }

    if any_auto_unison {
        let auto_val = ir.get_mut("automation").expect("validated automation");
        let orig_lanes =
            std::mem::take(auto_val.as_array_mut().expect("validated automation array"));
        let mut expanded = Vec::<Value>::with_capacity(total_lanes);
        let apply_auto_voice = |lane_val: &mut Value,
                                plan: &UnisonPlan,
                                kind: AutoKind,
                                voice_id: &str,
                                suffix: &str,
                                voice: usize| {
            let obj = lane_val
                .as_object_mut()
                .expect("validated automation object");
            let out_suffix = match kind {
                AutoKind::GainDb {
                    retarget_to_db: true,
                } => "gainDb",
                _ => suffix,
            };
            obj.insert(
                "target".into(),
                Value::String(format!("{voice_id}.{out_suffix}")),
            );
            match kind {
                AutoKind::Copy => {}
                AutoKind::Pan => {
                    let offset = voice_pos(voice, plan.voices) * plan.spread;
                    if let Some(pts) = obj.get_mut("points").and_then(Value::as_array_mut) {
                        for p in pts {
                            let po = p.as_object_mut().expect("validated point");
                            let v = po["val"].as_f64().expect("validated pan value");
                            po.insert(
                                "val".into(),
                                json!(clean_zero((v + offset).clamp(-1.0, 1.0))),
                            );
                        }
                    }
                }
                AutoKind::GainLinear => {
                    if let Some(pts) = obj.get_mut("points").and_then(Value::as_array_mut) {
                        for p in pts {
                            let po = p.as_object_mut().expect("validated point");
                            let v = po["val"].as_f64().expect("validated gain value");
                            po.insert("val".into(), json!(clean_zero(v * plan.gain_scale)));
                        }
                    }
                }
                AutoKind::GainDb { .. } => {
                    if let Some(pts) = obj.get_mut("points").and_then(Value::as_array_mut) {
                        for p in pts {
                            let po = p.as_object_mut().expect("validated point");
                            let v = po["val"].as_f64().expect("validated gainDb value");
                            po.insert("val".into(), json!(clean_zero(v + plan.gain_delta_db)));
                        }
                    }
                }
            }
        };

        for (mut lane, entry) in orig_lanes.into_iter().zip(auto_plans) {
            if let Some(ep) = entry {
                let plan = &plans[ep.plan_idx];
                for (offset, clone_id) in plan.clone_ids.iter().enumerate() {
                    let mut dup = lane.clone();
                    apply_auto_voice(&mut dup, plan, ep.kind, clone_id, &ep.suffix, offset + 1);
                    expanded.push(dup);
                }
                apply_auto_voice(&mut lane, plan, ep.kind, &plan.src_id, &ep.suffix, 0);
                expanded.push(lane);
            } else {
                expanded.push(lane);
            }
        }
        *auto_val = Value::Array(expanded);
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn approx(a: f64, b: f64, eps: f64) {
        assert!((a - b).abs() <= eps, "expected {a} ≈ {b} (eps={eps})");
    }

    fn base_ir() -> Value {
        json!({
            "irVersion": 2,
            "meta": {"title": "unison", "tempo": 120, "bars": 2, "durationSec": 4.0},
            "mixer": {
                "sends": [{"id": "verb", "type": "reverb"}]
            },
            "channels": [
                {
                    "id": "pad",
                    "preset": "va_pad",
                    "gainDb": 0.0,
                    "pan": 0.0,
                    "params": {
                        "tune": 1.0,
                        "brightness": 0.7,
                        "unison": {"voices": 3, "detuneCents": 20.0, "spread": 0.6}
                    }
                },
                {"id": "kick", "preset": "kick", "gainDb": -3.0}
            ],
            "patterns": {
                "p": {
                    "bars": 1,
                    "notes": [
                        {"ch": "pad", "beat": 0.0, "dur": 1.0, "midi": 60, "vel": 0.8},
                        {"ch": "kick", "beat": 0.0, "dur": 0.25, "midi": 36, "vel": 1.0}
                    ]
                }
            },
            "playlist": [{"pattern": "p", "bar": 0, "repeat": 1}],
            "automation": [
                {"target": "pad.cutoff", "points": [{"bar": 0, "val": 800}, {"bar": 2, "val": 2400}]},
                {"target": "pad.pan", "points": [{"bar": 0, "val": 0.5}]},
                {"target": "pad.gain", "points": [{"bar": 0, "val": 0.5}, {"bar": 1, "val": 1.0}]},
                {"target": "pad.gain", "points": [{"bar": 0, "val": 3.0}, {"bar": 1, "val": 4.0}]},
                {"target": "pad.gainDb", "points": [{"bar": 0, "val": -6.0}]},
                {"target": "pad.sends.verb", "points": [{"bar": 0, "val": 0.3}]},
                {"target": "master.gain", "points": [{"bar": 0, "val": 0.0}]}
            ]
        })
    }

    #[test]
    fn noop_without_unison() {
        let mut ir = json!({
            "irVersion": 2,
            "meta": {"title": "plain", "tempo": 120, "bars": 1},
            "channels": [{"id": "b", "preset": "bell"}],
            "patterns": {},
            "playlist": []
        });
        let before = ir.clone();
        expand(&mut ir).unwrap();
        assert_eq!(ir, before);
    }

    #[test]
    fn expands_odd_voices_symmetrically_and_is_idempotent() {
        let mut ir = base_ir();
        expand(&mut ir).unwrap();

        let chs = ir["channels"].as_array().unwrap();
        assert_eq!(chs.len(), 4);
        assert_eq!(chs[0]["id"], "pad");
        assert_eq!(chs[1]["id"], "kick");
        assert_eq!(chs[2]["id"], "pad__u2");
        assert_eq!(chs[3]["id"], "pad__u3");

        let scale = 1.0 / 3.0_f64.sqrt();
        let expected_gain_db = -10.0 * 3.0_f64.log10();
        for &(idx, pos) in &[(0usize, -1.0), (2, 0.0), (3, 1.0)] {
            assert!(chs[idx]["params"].get("unison").is_none());
            approx(
                chs[idx]["gainDb"].as_f64().unwrap(),
                expected_gain_db,
                1e-12,
            );
            approx(
                db_to_lin(chs[idx]["gainDb"].as_f64().unwrap()),
                scale,
                1e-12,
            );
            approx(chs[idx]["pan"].as_f64().unwrap(), pos * 0.6, 1e-12);
            approx(
                chs[idx]["params"]["tune"].as_f64().unwrap(),
                1.0 + pos * 0.2,
                1e-12,
            );
            assert_eq!(chs[idx]["params"]["brightness"], 0.7);
        }

        let notes = ir["patterns"]["p"]["notes"].as_array().unwrap();
        assert_eq!(notes.len(), 4);
        let pad_notes: Vec<_> = notes
            .iter()
            .filter(|n| matches!(n["ch"].as_str(), Some("pad" | "pad__u2" | "pad__u3")))
            .collect();
        assert_eq!(pad_notes.len(), 3);
        assert_eq!(notes.iter().filter(|n| n["ch"] == "kick").count(), 1);

        let autos = ir["automation"].as_array().unwrap();
        assert_eq!(autos.len(), 19);
        assert_eq!(
            autos
                .iter()
                .filter(|a| a["target"] == "master.gain")
                .count(),
            1
        );

        // Linear gain scaled directly by 1/sqrt(3).
        let lin_u3 = autos
            .iter()
            .find(|a| a["target"] == "pad__u3.gain")
            .unwrap();
        approx(
            lin_u3["points"][0]["val"].as_f64().unwrap(),
            0.5 * scale,
            1e-12,
        );
        approx(
            lin_u3["points"][1]["val"].as_f64().unwrap(),
            1.0 * scale,
            1e-12,
        );

        // All-positive dB `.gain` lane retargeted to `.gainDb` so unit interpretation stays dB.
        let db_lanes_u3: Vec<_> = autos
            .iter()
            .filter(|a| a["target"] == "pad__u3.gainDb")
            .collect();
        assert_eq!(db_lanes_u3.len(), 2);
        approx(
            db_lanes_u3[0]["points"][0]["val"].as_f64().unwrap(),
            3.0 + expected_gain_db,
            1e-12,
        );
        approx(
            db_lanes_u3[1]["points"][0]["val"].as_f64().unwrap(),
            -6.0 + expected_gain_db,
            1e-12,
        );

        // Pan automation offset symmetrically and clamped to [-1, 1].
        let pan_0 = autos.iter().find(|a| a["target"] == "pad.pan").unwrap();
        let pan_2 = autos.iter().find(|a| a["target"] == "pad__u2.pan").unwrap();
        let pan_3 = autos.iter().find(|a| a["target"] == "pad__u3.pan").unwrap();
        approx(pan_0["points"][0]["val"].as_f64().unwrap(), -0.1, 1e-12);
        approx(pan_2["points"][0]["val"].as_f64().unwrap(), 0.5, 1e-12);
        approx(pan_3["points"][0]["val"].as_f64().unwrap(), 1.0, 1e-12);

        // Re-running expand after consuming params.unison is a no-op.
        let after = ir.clone();
        expand(&mut ir).unwrap();
        assert_eq!(ir, after);
    }

    #[test]
    fn expands_even_acid_bass_voices_and_avoids_id_collisions() {
        let mut ir = json!({
            "irVersion": 2,
            "meta": {"title": "even", "tempo": 120, "bars": 1},
            "channels": [
                {
                    "id": "acid",
                    "preset": "acid_bass",
                    "gainDb": 0.0,
                    "pan": 0.0,
                    "params": {"unison": {"voices": 4, "detuneCents": 30.0, "spread": 0.9}}
                },
                {"id": "acid__u2", "preset": "bell"}
            ],
            "patterns": {},
            "playlist": []
        });
        expand(&mut ir).unwrap();
        let chs = ir["channels"].as_array().unwrap();
        assert_eq!(chs.len(), 5);
        assert_eq!(chs[0]["id"], "acid");
        assert_eq!(chs[1]["id"], "acid__u2");
        assert_eq!(chs[2]["id"], "acid__u2_2");
        assert_eq!(chs[3]["id"], "acid__u3");
        assert_eq!(chs[4]["id"], "acid__u4");
        let expected_positions = [-1.0, -1.0 / 3.0, 1.0 / 3.0, 1.0];
        for (&idx, &pos) in [0usize, 2, 3, 4].iter().zip(&expected_positions) {
            approx(db_to_lin(chs[idx]["gainDb"].as_f64().unwrap()), 0.5, 1e-12);
            approx(chs[idx]["pan"].as_f64().unwrap(), pos * 0.9, 1e-12);
            approx(
                chs[idx]["params"]["tune"].as_f64().unwrap(),
                pos * 0.3,
                1e-12,
            );
        }
    }

    #[test]
    fn rejects_invalid_unison_fields() {
        let cases = [
            json!(null),
            json!(true),
            json!({"voices": 1, "detuneCents": 10, "spread": 0.5}),
            json!({"voices": 10, "detuneCents": 10, "spread": 0.5}),
            json!({"voices": 3.0, "detuneCents": 10, "spread": 0.5}),
            json!({"voices": 3, "detuneCents": -1, "spread": 0.5}),
            json!({"voices": 3, "detuneCents": 101, "spread": 0.5}),
            json!({"voices": 3, "detuneCents": 10, "spread": -0.1}),
            json!({"voices": 3, "detuneCents": 10, "spread": 1.1}),
            json!({"voices": 3, "detuneCents": 10}),
            json!({"voices": 3, "detuneCents": 10, "spread": 0.5, "extra": 1}),
        ];
        for bad in cases {
            let mut ir = base_ir();
            ir["channels"][0]["params"]["unison"] = bad;
            let snap = ir.clone();
            assert!(expand(&mut ir).is_err());
            assert_eq!(ir, snap);
        }
    }

    #[test]
    fn rejects_non_saw_presets_sampled_and_ambiguous_cases() {
        for preset in [
            "bell",
            "warm_pad",
            "sub_bass",
            "lead",
            "pluck",
            "va_saw",
            "fm_va_pad",
        ] {
            let mut ir = base_ir();
            ir["channels"][0]["preset"] = json!(preset);
            assert!(expand(&mut ir).is_err(), "preset {preset} should fail");
        }

        // Conflicting preset and synth.
        let mut ir = base_ir();
        ir["channels"][0]["synth"] = json!("acid_bass");
        assert!(expand(&mut ir).is_err());

        // Sampled channel rejected.
        let mut ir = base_ir();
        ir["channels"][0]["params"]["sampler"] = json!({"zones": []});
        assert!(expand(&mut ir).is_err());

        // Convolution rejected.
        let mut ir = base_ir();
        ir["channels"][0]["params"]["convolution"] = json!({"ir": "hall.wav"});
        assert!(expand(&mut ir).is_err());

        // Conflicting tune aliases rejected.
        let mut ir = base_ir();
        ir["channels"][0]["params"]["tuneSemitones"] = json!(2.0);
        assert!(expand(&mut ir).is_err());

        // Tune overflow past HMP2 +/-24 semitones rejected.
        let mut ir = base_ir();
        ir["channels"][0]["params"]["tune"] = json!(23.8);
        ir["channels"][0]["params"]["unison"]["detuneCents"] = json!(50.0);
        assert!(expand(&mut ir).is_err());

        // Ambiguous channel IDs rejected.
        for bad_id in ["master", "sends", "pad.1", "verb"] {
            let mut ir = base_ir();
            ir["channels"][0]["id"] = json!(bad_id);
            assert!(expand(&mut ir).is_err(), "id {bad_id} should fail");
        }

        // Unsupported automation target on unison channel rejected.
        let mut ir = base_ir();
        ir["automation"].as_array_mut().unwrap().push(json!({
            "target": "pad.tune",
            "points": [{"bar": 0, "val": 1.0}]
        }));
        let snap = ir.clone();
        assert!(expand(&mut ir).is_err());
        assert_eq!(ir, snap);
    }

    #[test]
    fn enforces_channel_note_and_automation_caps() {
        // 255 + (2 - 1) = 256 succeeds; 256 + (2 - 1) = 257 fails.
        let make_ch_ir = |count: usize| {
            let mut chs: Vec<Value> = (0..count)
                .map(|i| json!({"id": format!("c{i}"), "preset": "va_pad"}))
                .collect();
            chs[0]["params"] = json!({"unison": {"voices": 2, "detuneCents": 10, "spread": 0.5}});
            json!({"irVersion": 2, "meta": {"tempo": 120, "bars": 1}, "channels": chs})
        };
        let mut ok_ir = make_ch_ir(255);
        expand(&mut ok_ir).unwrap();
        assert_eq!(ok_ir["channels"].as_array().unwrap().len(), 256);

        let mut too_many = make_ch_ir(256);
        let snap = too_many.clone();
        assert!(expand(&mut too_many).is_err());
        assert_eq!(too_many, snap);

        // Pattern note cap: 32769 notes * 2 voices = 65538 > 65536.
        let notes: Vec<Value> = (0..32_769)
            .map(|_| json!({"ch": "pad", "beat": 0.0, "dur": 0.25, "midi": 60, "vel": 0.5}))
            .collect();
        let mut note_ir = json!({
            "irVersion": 2,
            "meta": {"tempo": 120, "bars": 1},
            "channels": [{
                "id": "pad",
                "preset": "va_pad",
                "params": {"unison": {"voices": 2, "detuneCents": 5, "spread": 0.5}}
            }],
            "patterns": {"p": {"bars": 1, "notes": notes}},
            "playlist": []
        });
        assert!(expand(&mut note_ir).is_err());
        assert_eq!(
            note_ir["patterns"]["p"]["notes"].as_array().unwrap().len(),
            32_769
        );

        // Automation point cap: 32769 points * 2 voices = 65538 > 65536.
        let pts: Vec<Value> = (0..32_769)
            .map(|i| json!({"bar": i, "val": 1000}))
            .collect();
        let mut auto_ir = json!({
            "irVersion": 2,
            "meta": {"tempo": 120, "bars": 1},
            "channels": [{
                "id": "pad",
                "preset": "va_pad",
                "params": {"unison": {"voices": 2, "detuneCents": 5, "spread": 0.5}}
            }],
            "automation": [{"target": "pad.cutoff", "points": pts}]
        });
        assert!(expand(&mut auto_ir).is_err());
        assert_eq!(
            auto_ir["automation"][0]["points"].as_array().unwrap().len(),
            32_769
        );
    }
}

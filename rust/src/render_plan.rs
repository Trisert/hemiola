//! Backend-independent, bounded ProjectIR -> HMP2 render plan.
mod unison;
mod electronic;
use serde_json::{json, Map, Value};
use std::collections::{BTreeMap, BTreeSet};

const MAX_EVENTS: usize = 65_536;
const MAX_AUTOMATION: usize = 65_536;
const MAX_FRAMES: u64 = 43_200_000;
const SAMPLE_RATE: f64 = 48_000.0;

#[derive(Clone, Debug)]
struct Channel {
    preset: u16,
    flags: u16,
    gain: f32,
    pan: f32,
    brightness: f32,
    space: f32,
    punch: f32,
    drive: f32,
    cutoff: f32,
    resonance: f32,
    sends: [f32; 3],
    tune: f32,
}

#[derive(Clone, Debug)]
struct Event {
    frame: u32,
    length: u32,
    freq: f32,
    gain: f32,
    channel: u16,
    preset: u16,
    seed: u32,
}

#[derive(Clone, Debug)]
struct Auto {
    frame: u32,
    ramp: u32,
    value: f32,
    target: u16,
    param: u8,
    curve: u8,
}

#[derive(Clone, Copy, Debug)]
struct Groove {
    swing: f64,
    humanize: f64,
    humanize_gain: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum AutoUnit {
    Raw,
    GainAuto,
    GainDb,
    DelayBeats,
    DelaySec,
}

#[derive(Clone, Copy, Debug)]
struct AutoTarget {
    target: u16,
    param: u8,
    unit: AutoUnit,
}

#[derive(Clone, Debug)]
pub struct RenderPlan {
    frames: u32,
    channels: Vec<Channel>,
    events: Vec<Event>,
    autos: Vec<Auto>,
    fx: [f32; 16],
    flags: u16,
}

fn n(v: &Value, k: &str, d: f64) -> f64 {
    v.get(k)
        .and_then(Value::as_f64)
        .filter(|x| x.is_finite())
        .unwrap_or(d)
}

fn obj(v: &Value) -> &Map<String, Value> {
    v.as_object().expect("validated object")
}

fn clamp(v: f64, lo: f64, hi: f64) -> f64 {
    v.max(lo).min(hi)
}

fn db(v: f64) -> f64 {
    10f64.powf(v / 20.0)
}

fn hash_seed(text: &str) -> u64 {
    let mut h: u64 = 1;
    for b in text.as_bytes() {
        h = (h * 31 + *b as u64) % 2_147_483_647;
    }
    h
}

fn unit(seed: u64, idx: u64, mul: u64, add: u64) -> f64 {
    (seed.wrapping_add((idx + 1).wrapping_mul(mul).wrapping_add(add)) % 2_147_483_647) as f64
        / 2_147_483_647.0
}

fn send_kind(s: &str) -> Option<usize> {
    match s {
        "reverb" => Some(0),
        "delay" => Some(1),
        "chorus" => Some(2),
        _ => None,
    }
}

fn send_num(send: &Value, keys: &[&str]) -> Option<f64> {
    let params = send.get("params").and_then(Value::as_object);
    for k in keys {
        if let Some(v) = params
            .and_then(|p| p.get(*k))
            .and_then(Value::as_f64)
            .filter(|x| x.is_finite())
        {
            return Some(v);
        }
        if let Some(v) = send
            .get(*k)
            .and_then(Value::as_f64)
            .filter(|x| x.is_finite())
        {
            return Some(v);
        }
    }
    None
}

fn send_return_level(send: &Value) -> Option<f64> {
    if let Some(v) = send_num(send, &["return", "returnGain"]) {
        return Some(clamp(v, 0.0, 1.5));
    }
    if let Some(g_db) = send_num(send, &["gainDb"]) {
        return Some(clamp(db(g_db), 0.0, 1.5));
    }
    None
}

fn supported_send_keys(kind: usize) -> &'static [&'static str] {
    match kind {
        0 => &[
            "decay",
            "time",
            "reverbTime",
            "t60",
            "damp",
            "damping",
            "predelayMs",
            "predelay_ms",
            "preDelayMs",
            "return",
            "returnGain",
            "gainDb",
        ],
        1 => &[
            "timeMs",
            "time_ms",
            "delayTimeMs",
            "cutoff",
            "timeBeats",
            "time_beats",
            "beats",
            "time",
            "delayTime",
            "feedback",
            "fb",
            "return",
            "returnGain",
            "gainDb",
        ],
        2 => &["rate", "rateHz", "depth", "mix", "return", "returnGain", "gainDb"],
        _ => &[],
    }
}

fn preset(ch: &Value) -> Result<u16, String> {
    let raw = ["preset", "synth"]
        .iter()
        .find_map(|k| ch.get(*k).and_then(Value::as_str).filter(|s| !s.is_empty()))
        .unwrap_or("bell")
        .to_ascii_lowercase()
        .replace('-', "_");
    if raw == "va_pad" { return Ok(7); }
    let s = raw
        .strip_prefix("fm_")
        .or_else(|| raw.strip_prefix("va_"))
        .unwrap_or(&raw);
    let id = match s {
        "bell" | "fm_bell" => 0,
        "epiano" | "electric_piano" | "fm_epiano" => 1,
        "warm_pad" | "pad" | "fm_warm_pad" => 2,
        "metallic" | "fm_metallic" => 3,
        "sub_bass" | "sub" => 4,
        "acid_bass" | "acid" => 5,
        "lead" => 6,
        "va_pad" | "analog_pad" => 7,
        "pluck" | "guitar" | "arp" | "harp" => 8,
        "pluck_bass" | "bass" => 9,
        "kick" | "drum" | "tom" => 10,
        "snare" => 11,
        "clap" => 12,
        "hat_closed" | "hat" | "noise" | "shaker" => 13,
        "hat_open" | "cymbal" => 14,
        "rim" | "perc" => 15,
        _ => return Err(format!("unsupported preset/synth alias \"{raw}\"")),
    };
    Ok(id)
}

fn groove_for(ch: &Value, meta_swing: f64) -> Groove {
    let g_obj = ch.get("groove").and_then(Value::as_object);
    let g = |k: &str, def: f64| {
        g_obj
            .and_then(|m| m.get(k))
            .and_then(Value::as_f64)
            .filter(|x| x.is_finite())
            .unwrap_or(def)
    };
    let swing = g_obj
        .and_then(|m| m.get("swing"))
        .and_then(Value::as_f64)
        .filter(|x| x.is_finite())
        .unwrap_or(meta_swing);
    Groove {
        swing: clamp(swing, 0.0, 0.5),
        humanize: clamp(g("humanize", 0.0), 0.0, 0.25),
        humanize_gain: clamp(g("humanizeGain", 0.0), 0.0, 1.0),
    }
}

fn resolve_auto_target(
    target_str: &str,
    ch_ids: &BTreeMap<String, u16>,
    send_kinds: &BTreeMap<String, usize>,
) -> Option<AutoTarget> {
    let (who, rest) = target_str.split_once('.')?;
    if who == "master" {
        let (param, unit) = match rest {
            "gain" => (11, AutoUnit::GainAuto),
            "gainDb" => (11, AutoUnit::GainDb),
            "master_gain" => (11, AutoUnit::Raw),
            "reverb_return" => (12, AutoUnit::Raw),
            "delay_return" => (13, AutoUnit::Raw),
            "chorus_mix" => (14, AutoUnit::Raw),
            "reverb_time" => (15, AutoUnit::Raw),
            "delay_time" => (16, AutoUnit::Raw),
            "delay_feedback" => (17, AutoUnit::Raw),
            "chorus_depth" => (18, AutoUnit::Raw),
            _ => return None,
        };
        return Some(AutoTarget {
            target: u16::MAX,
            param,
            unit,
        });
    }

    if let Some(&ci) = ch_ids.get(who) {
        let (param, unit) = match rest {
            "gain" => (0, AutoUnit::GainAuto),
            "gainDb" => (0, AutoUnit::GainDb),
            "pan" => (1, AutoUnit::Raw),
            "cutoff" | "cutoffHz" | "cutoff_hz" => (2, AutoUnit::Raw),
            "resonance" | "res" => (3, AutoUnit::Raw),
            "brightness" => (4, AutoUnit::Raw),
            "space" => (5, AutoUnit::Raw),
            "punch" => (6, AutoUnit::Raw),
            "drive" => (7, AutoUnit::Raw),
            "send_reverb" | "sends.reverb" | "send.reverb" => (8, AutoUnit::Raw),
            "send_delay" | "sends.delay" | "send.delay" => (9, AutoUnit::Raw),
            "send_chorus" | "sends.chorus" | "send.chorus" => (10, AutoUnit::Raw),
            _ => {
                let send_id = rest
                    .strip_prefix("sends.")
                    .or_else(|| rest.strip_prefix("send."))?;
                let kind = *send_kinds.get(send_id)?;
                ((8 + kind) as u8, AutoUnit::Raw)
            }
        };
        return Some(AutoTarget {
            target: ci,
            param,
            unit,
        });
    }

    let (send_id, param_name) = if who == "sends" {
        rest.split_once('.')?
    } else {
        (who, rest)
    };
    let kind = *send_kinds.get(send_id)?;
    let (param, unit) = match (kind, param_name) {
        (0, "return" | "returnGain") => (12, AutoUnit::Raw),
        (0, "gain") => (12, AutoUnit::GainAuto),
        (0, "gainDb") => (12, AutoUnit::GainDb),
        (0, "time" | "decay" | "reverbTime" | "t60") => (15, AutoUnit::Raw),
        (1, "return" | "returnGain") => (13, AutoUnit::Raw),
        (1, "gain") => (13, AutoUnit::GainAuto),
        (1, "gainDb") => (13, AutoUnit::GainDb),
        (1, "timeMs" | "time_ms" | "delayTimeMs") => (16, AutoUnit::Raw),
        (1, "timeBeats" | "time_beats" | "beats") => (16, AutoUnit::DelayBeats),
        (1, "time" | "delayTime") => (16, AutoUnit::DelaySec),
        (1, "feedback" | "fb") => (17, AutoUnit::Raw),
        (2, "mix") => (14, AutoUnit::Raw),
        (2, "depth") => (18, AutoUnit::Raw),
        _ => return None,
    };
    Some(AutoTarget {
        target: u16::MAX,
        param,
        unit,
    })
}

fn clamp_auto_value(param: u8, v: f64) -> Result<f32, String> {
    if !v.is_finite() {
        return Err("automation value must be finite".into());
    }
    let c = match param {
        0 | 11 => {
            if !(0.0..=2.0).contains(&v) {
                return Err("gain automation value converts outside HMP2 0..2".into());
            }
            v
        }
        1 => clamp(v, -1.0, 1.0),
        2 => clamp(v, 20.0, 20_000.0),
        3..=10 | 14 => clamp(v, 0.0, 1.0),
        12 | 13 => clamp(v, 0.0, 1.5),
        15 => clamp(v, 0.2, 8.0),
        16 => clamp(v, 20.0, 1300.0),
        17 => clamp(v, 0.0, 0.82),
        18 => clamp(v, 0.0, 2.0),
        _ => return Err(format!("unsupported automation param id {param}")),
    };
    Ok(c as f32)
}

fn put_u16(b: &mut [u8], o: usize, x: u16) {
    b[o..o + 2].copy_from_slice(&x.to_le_bytes());
}

fn put_u32(b: &mut [u8], o: usize, x: u32) {
    b[o..o + 4].copy_from_slice(&x.to_le_bytes());
}

fn put_f32(b: &mut [u8], o: usize, x: f32) {
    b[o..o + 4].copy_from_slice(&x.to_le_bytes());
}

impl RenderPlan {
    pub fn from_ir(ir: &Value) -> Result<Self, String> {
        crate::ir::validate(ir).map_err(|e| {
            e.into_iter()
                .map(|x| x.to_string())
                .collect::<Vec<_>>()
                .join("\n")
        })?;
        let root = obj(ir);
        let meta = obj(&root["meta"]);
        let tempo = n(&root["meta"], "tempo", 120.0);
        if !tempo.is_finite() || !(tempo > 0.0) {
            return Err("IR meta.tempo must be > 0".into());
        }
        let seconds = n(
            &root["meta"],
            "durationSec",
            n(&root["meta"], "bars", 1.0) * 240.0 / tempo,
        );
        if !seconds.is_finite() || !(seconds > 0.0) {
            return Err("IR durationSec must be > 0".into());
        }
        let fr = (seconds * SAMPLE_RATE).round();
        if !fr.is_finite() || fr < 1.0 || fr > MAX_FRAMES as f64 {
            return Err("duration exceeds HMP2 frame limit 1..43200000".into());
        }
        let frames = fr as u32;
        let meta_swing = meta
            .get("swing")
            .and_then(Value::as_f64)
            .filter(|x| x.is_finite())
            .unwrap_or(0.0);
        let sec_per_beat = 60.0 / tempo;
        let sec_per_cycle = sec_per_beat * 4.0;

        let mut fx: [f32; 16] = [
            2.0, 0.4, 0.0, 1.0, 375.0, 0.35, 1.0, 0.0, 0.5, 0.5, 0.0, 1.0, 1.0, -12.0, 3.0, 0.98,
        ];
        let mut flags: u16 = 1;
        let mut send_kinds = BTreeMap::<String, usize>::new();
        let mut send_configured = [false; 3];

        if let Some(sends) = root
            .get("mixer")
            .and_then(|m| m.get("sends"))
            .and_then(Value::as_array)
        {
            for send in sends {
                let Some(id) = send.get("id").and_then(Value::as_str) else {
                    continue;
                };
                let Some(kind) = send
                    .get("type")
                    .and_then(Value::as_str)
                    .and_then(send_kind)
                else {
                    continue;
                };
                send_kinds.insert(id.to_string(), kind);
                if send_configured[kind] {
                    continue;
                }
                send_configured[kind] = true;
                match kind {
                    0 => {
                        if let Some(v) = send_num(send, &["decay", "time", "reverbTime", "t60"]) {
                            fx[0] = clamp(v, 0.2, 8.0) as f32;
                        }
                        if let Some(v) = send_num(send, &["damp", "damping"]) {
                            fx[1] = clamp(v, 0.0, 1.0) as f32;
                        }
                        if let Some(v) =
                            send_num(send, &["predelayMs", "predelay_ms", "preDelayMs"])
                        {
                            fx[2] = clamp(v, 0.0, 150.0) as f32;
                        }
                        if let Some(v) = send_return_level(send) {
                            fx[3] = v as f32;
                        }
                    }
                    1 => {
                        if let Some(v) = send_num(send, &["timeMs", "time_ms", "delayTimeMs"]) {
                            fx[4] = clamp(v, 20.0, 1300.0) as f32;
                        } else if let Some(v) =
                            send_num(send, &["timeBeats", "time_beats", "beats"])
                        {
                            fx[4] = clamp(v * 60_000.0 / tempo, 20.0, 1300.0) as f32;
                        } else if let Some(v) = send_num(send, &["time", "delayTime"]) {
                            fx[4] = clamp(v * 1000.0, 20.0, 1300.0) as f32;
                        }
                        if let Some(v) = send_num(send, &["feedback", "fb"]) {
                            fx[5] = clamp(v, 0.0, 0.82) as f32;
                        }
                        if let Some(v) = send_return_level(send) {
                            fx[6] = v as f32;
                        }
                    }
                    2 => {
                        if let Some(v) = send_num(send, &["rate", "rateHz"]) {
                            fx[8] = clamp(v, 0.05, 8.0) as f32;
                        }
                        if let Some(v) = send_num(send, &["depth"]) {
                            fx[9] = clamp(v, 0.0, 2.0) as f32;
                        }
                        fx[10] = clamp(send_num(send, &["mix"]).unwrap_or(1.0), 0.0, 1.0) as f32;
                        if let Some(v) = send_return_level(send) {
                            fx[11] = v as f32;
                        }
                    }
                    _ => {}
                }
            }
        }

        if let Some(master) = root
            .get("mixer")
            .and_then(|m| m.get("master"))
            .and_then(Value::as_object)
        {
            if let Some(gain_db) = master.get("gainDb").and_then(Value::as_f64) {
                if !gain_db.is_finite() {
                    return Err("mixer.master.gainDb must be finite".into());
                }
                let g = db(gain_db);
                if !(0.0..=2.0).contains(&g) {
                    return Err("mixer.master.gainDb converts outside HMP2 0..2".into());
                }
                fx[12] = g as f32;
            }
            if let Some(ceiling_db) = master.get("ceilingDb").and_then(Value::as_f64) {
                if !ceiling_db.is_finite() {
                    return Err("mixer.master.ceilingDb must be finite".into());
                }
                fx[15] = clamp(db(ceiling_db), 0.5, 0.98) as f32;
            }
            if master.get("fade").and_then(Value::as_bool) == Some(false) {
                flags &= !1;
            }
            if master.get("bypassComp").and_then(Value::as_bool) == Some(true) {
                flags |= 2;
            }
            if let Some(comp) = master.get("comp").and_then(Value::as_object) {
                if let Some(th) = ["threshDb", "thresholdDb", "threshold"]
                    .iter()
                    .find_map(|k| comp.get(*k).and_then(Value::as_f64).filter(|x| x.is_finite()))
                {
                    fx[13] = clamp(th, -30.0, 0.0) as f32;
                }
                if let Some(ratio) = comp
                    .get("ratio")
                    .and_then(Value::as_f64)
                    .filter(|x| x.is_finite())
                {
                    fx[14] = clamp(ratio, 1.2, 12.0) as f32;
                }
                if comp.get("bypass").and_then(Value::as_bool) == Some(true)
                    || comp.get("enabled").and_then(Value::as_bool) == Some(false)
                {
                    flags |= 2;
                }
            }
        }

        let chs = root
            .get("channels")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if chs.is_empty() || chs.len() > 256 {
            return Err("HMP2 requires 1..256 channels".into());
        }
        let mut ids = BTreeMap::<String, u16>::new();
        let mut grooves = Vec::<Groove>::with_capacity(chs.len());
        let mut channels = Vec::<Channel>::with_capacity(chs.len());
        for (i, ch) in chs.iter().enumerate() {
            let ch_id = ch["id"].as_str().ok_or("channel id missing")?;
            ids.insert(ch_id.to_string(), i as u16);
            grooves.push(groove_for(ch, meta_swing));
            let p = ch.get("params").unwrap_or(&Value::Null);
            let mut sends = [0.0f32; 3];
            if let Some(m) = ch.get("sends").and_then(Value::as_object) {
                for (send_id, v) in m {
                    if let Some(&ix) = send_kinds.get(send_id) {
                        let sv = v.as_f64().filter(|x| x.is_finite()).unwrap_or(0.0);
                        sends[ix] = clamp(sends[ix] as f64 + sv, 0.0, 1.0) as f32;
                    }
                }
            }
            let gain = db(n(ch, "gainDb", 0.0));
            if !gain.is_finite() || !(0.0..=2.0).contains(&gain) {
                return Err(format!(
                    "channels[{i}].gainDb converts outside HMP2 0..2"
                ));
            }
            let raw_cutoff = n(p, "cutoff", 0.0);
            let cutoff = if raw_cutoff == 0.0 {
                0.0
            } else {
                clamp(raw_cutoff, 20.0, 20_000.0) as f32
            };
            let resonance = p
                .get("resonance")
                .and_then(Value::as_f64)
                .filter(|x| x.is_finite())
                .map(|x| if x < 0.0 { -1.0 } else { clamp(x, 0.0, 1.0) as f32 })
                .unwrap_or(-1.0);
            let drive = clamp(n(p, "drive", 0.0), 0.0, 1.0) as f32;
            let tune = p
                .get("tuneSemitones")
                .or_else(|| p.get("tune"))
                .or_else(|| ch.get("tuneSemitones"))
                .or_else(|| ch.get("tune"))
                .and_then(Value::as_f64)
                .filter(|x| x.is_finite())
                .unwrap_or(0.0);
            if !(-24.0..=24.0).contains(&tune) {
                return Err(format!("channels[{i}].tune exceeds HMP2 -24..24 semitones"));
            }
            let mut ch_flags: u16 = 0;
            if ch.get("mute").and_then(Value::as_bool).unwrap_or(false) {
                ch_flags |= 1;
            }
            if ch.get("solo").and_then(Value::as_bool).unwrap_or(false) {
                ch_flags |= 2;
            }
            if cutoff > 0.0 || resonance >= 0.0 {
                ch_flags |= 4;
            }
            if drive > 0.0 {
                ch_flags |= 8;
            }
            channels.push(Channel {
                preset: preset(ch)?,
                flags: ch_flags,
                gain: gain as f32,
                pan: clamp(n(ch, "pan", 0.0), -1.0, 1.0) as f32,
                brightness: clamp(n(p, "brightness", 0.5), 0.0, 1.0) as f32,
                space: clamp(n(p, "space", 0.5), 0.0, 1.0) as f32,
                punch: clamp(n(p, "punch", 0.5), 0.0, 1.0) as f32,
                drive,
                cutoff,
                resonance,
                sends,
                tune: tune as f32,
            });
        }

        let patterns = root
            .get("patterns")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        let mut events = Vec::<Event>::new();
        let mut ev_idx = BTreeMap::<u16, u64>::new();
        let mut seed_by_ch = BTreeMap::<u16, u64>::new();
        let mut clips = root
            .get("playlist")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        clips.sort_by(|a, b| n(a, "bar", 0.0).total_cmp(&n(b, "bar", 0.0)));

        for clip in &clips {
            if clip.get("mute").and_then(Value::as_bool).unwrap_or(false) {
                continue;
            }
            let name = clip
                .get("pattern")
                .and_then(Value::as_str)
                .ok_or("playlist pattern missing")?;
            let pat = patterns
                .get(name)
                .ok_or_else(|| format!("unknown pattern {name}"))?;
            let bars = n(pat, "bars", 1.0).max(1.0);
            let repeat = clip
                .get("repeat")
                .map(|v| {
                    v.as_u64()
                        .filter(|x| *x > 0)
                        .ok_or("playlist.repeat must be a positive JSON integer")
                })
                .transpose()?
                .unwrap_or(1);
            if repeat > 65_536 {
                return Err("playlist repeat exceeds 65536".into());
            }
            let tr = clip
                .get("transpose")
                .map(|v| {
                    v.as_i64()
                        .ok_or("playlist.transpose must be a JSON integer")
                })
                .transpose()?
                .unwrap_or(0) as f64;
            let clip_gain = db(n(clip, "gainDb", 0.0));
            let bar0 = n(clip, "bar", 0.0);
            let notes = pat
                .get("notes")
                .and_then(Value::as_array)
                .ok_or("pattern notes missing")?;
            let projected = (notes.len() as u64)
                .checked_mul(repeat)
                .ok_or("expanded event count overflow")?;
            if projected > MAX_EVENTS as u64 || events.len() as u64 + projected > MAX_EVENTS as u64
            {
                return Err("expanded event limit 65536 exceeded".into());
            }

            for r in 0..repeat {
                let rep_off_beats = r as f64 * bars * 4.0;
                for (ni, note) in notes.iter().enumerate() {
                    if events.len() >= MAX_EVENTS {
                        return Err("expanded event limit 65536 exceeded".into());
                    }
                    let ch_id = note
                        .get("ch")
                        .and_then(Value::as_str)
                        .ok_or("note channel missing")?;
                    let ci = *ids
                        .get(ch_id)
                        .ok_or_else(|| format!("note references unknown channel {ch_id}"))?;
                    let groove = grooves[ci as usize];
                    let local_beat = n(note, "beat", 0.0);
                    let beat = bar0 * 4.0 + rep_off_beats + local_beat;
                    let start0 = beat * sec_per_beat;
                    if !start0.is_finite() {
                        return Err("expanded event start is not finite".into());
                    }
                    if start0 >= seconds {
                        continue;
                    }
                    let dur_beats = n(note, "dur", 0.25);
                    if !dur_beats.is_finite() || dur_beats < 0.0 {
                        return Err("expanded event duration must be finite and >= 0".into());
                    }
                    let seconds_len = dur_beats * sec_per_beat;
                    if !seconds_len.is_finite() || seconds_len * SAMPLE_RATE > u32::MAX as f64 {
                        return Err("expanded event length exceeds HMP2 range".into());
                    }
                    let vel = clamp(n(note, "vel", 0.85), 0.0, 1.0);
                    let accent = if note
                        .get("accent")
                        .and_then(Value::as_bool)
                        .unwrap_or(false)
                    {
                        1.25
                    } else {
                        1.0
                    };
                    let mut gain = vel * clip_gain * accent;
                    if !gain.is_finite() || !(0.0..=1.25).contains(&gain) {
                        return Err(format!(
                            "expanded event for channel {ch_id} exceeds HMP2 gain range 0..1.25 (pattern \"{name}\" note[{ni}] beat {local_beat}: vel={vel:.3}, clipGain={clip_gain:.3}, accent={accent:.2} -> gain={gain:.3})"
                        ));
                    }
                    if !(gain > 0.0) {
                        continue;
                    }

                    let freq = if let Some(m) = note
                        .get("midi")
                        .and_then(Value::as_f64)
                        .filter(|x| x.is_finite())
                    {
                        440.0 * 2f64.powf((m + tr - 69.0) / 12.0)
                    } else {
                        let f = n(note, "freq", 0.0);
                        if f > 0.0 && tr != 0.0 {
                            f * 2f64.powf(tr / 12.0)
                        } else {
                            f
                        }
                    };
                    if !freq.is_finite() || freq < 0.0 {
                        return Err(format!(
                            "expanded event for channel {ch_id} exceeds HMP2 frequency range"
                        ));
                    }

                    let seed = *seed_by_ch.entry(ci).or_insert_with(|| hash_seed(ch_id));
                    let idx = *ev_idx.get(&ci).unwrap_or(&0);
                    let mut start = start0;
                    if groove.swing > 0.0 {
                        let pos = ((start / sec_per_cycle) % 1.0 + 1.0) % 1.0;
                        let eighth = pos * 8.0;
                        if (eighth.floor() as i64) % 2 == 1 {
                            start += groove.swing * (sec_per_cycle / 8.0);
                        }
                    }
                    if groove.humanize > 0.0 {
                        let r1 = unit(seed, idx, 48271, 0);
                        start += (r1 * 2.0 - 1.0) * groove.humanize;
                    }
                    if start < 0.0 {
                        start = 0.0;
                    }
                    if start >= seconds {
                        continue;
                    }
                    if groove.humanize_gain > 0.0 {
                        let r2 = unit(seed, idx, 69621, 12345);
                        gain *= 1.0 + (r2 * 2.0 - 1.0) * groove.humanize_gain;
                        gain = clamp(gain, 0.001, 1.25);
                    }
                    ev_idx.insert(ci, idx + 1);

                    let start_f = (start * SAMPLE_RATE).floor().max(0.0);
                    if start_f >= frames as f64 {
                        continue;
                    }
                    let start_frame = start_f as u32;
                    let length = (seconds_len * SAMPLE_RATE).ceil().max(1.0) as u32;
                    let explicit_seed = note
                        .get("seed")
                        .and_then(Value::as_u64)
                        .and_then(|s| u32::try_from(s).ok())
                        .filter(|s| *s != 0);
                    let ev_seed = explicit_seed.unwrap_or_else(|| (seed as u32).wrapping_add(idx as u32));
                    events.push(Event {
                        frame: start_frame,
                        length,
                        freq: freq as f32,
                        gain: gain as f32,
                        channel: ci,
                        preset: 0xffff,
                        seed: if ev_seed == 0 { 1 } else { ev_seed },
                    });
                }
            }
        }
        events.sort_by_key(|e| e.frame);

        let mut auto_lanes = BTreeMap::<(u16, u8), Vec<(u32, f32, u8)>>::new();
        if let Some(list) = root.get("automation").and_then(Value::as_array) {
            for lane in list {
                let target_str = lane.get("target").and_then(Value::as_str).unwrap_or("");
                let at = resolve_auto_target(target_str, &ids, &send_kinds)
                    .ok_or_else(|| format!("unsupported automation target {target_str}"))?;
                let points = lane
                    .get("points")
                    .and_then(Value::as_array)
                    .ok_or_else(|| format!("automation points missing for {target_str}"))?;
                let mut raw_points = Vec::<(u32, f64, u8)>::with_capacity(points.len());
                for point in points {
                    let bar = n(point, "bar", 0.0);
                    if !bar.is_finite() || bar < 0.0 {
                        return Err(format!("invalid automation bar for {target_str}"));
                    }
                    let frame_f = (bar * 4.0 * sec_per_beat * SAMPLE_RATE).round();
                    if !frame_f.is_finite() || frame_f < 0.0 || frame_f > u32::MAX as f64 {
                        return Err(format!("automation frame out of range for {target_str}"));
                    }
                    let curve = match point
                        .get("curve")
                        .and_then(Value::as_str)
                        .unwrap_or("linear")
                    {
                        "linear" => 0,
                        "exp" => 1,
                        "step" => 2,
                        _ => return Err("invalid automation curve".into()),
                    };
                    let val = point
                        .get("val")
                        .and_then(Value::as_f64)
                        .filter(|x| x.is_finite())
                        .ok_or_else(|| format!("invalid automation value for {target_str}"))?;
                    raw_points.push((frame_f as u32, val, curve));
                }
                let use_db = match at.unit {
                    AutoUnit::GainDb => true,
                    AutoUnit::GainAuto => raw_points.iter().any(|p| p.1 < 0.0 || p.1 > 2.0),
                    _ => false,
                };
                let entry = auto_lanes.entry((at.target, at.param)).or_default();
                for (rf, val, curve) in raw_points {
                    let converted = match at.unit {
                        AutoUnit::GainDb => db(val),
                        AutoUnit::GainAuto if use_db => db(val),
                        AutoUnit::DelayBeats => val * 60_000.0 / tempo,
                        AutoUnit::DelaySec => val * 1000.0,
                        _ => val,
                    };
                    let v = clamp_auto_value(at.param, converted)?;
                    entry.push((rf, v, curve));
                }
            }
        }

        let mut autos = Vec::<Auto>::new();
        for (&(target, param), lane_pts) in &mut auto_lanes {
            if target != u16::MAX {
                let ci = target as usize;
                if param == 2 || param == 3 {
                    channels[ci].flags |= 4;
                } else if param == 7 {
                    channels[ci].flags |= 8;
                }
            }
            lane_pts.sort_by_key(|p| p.0);
            let mut deduped = Vec::<(u32, f32, u8)>::with_capacity(lane_pts.len());
            for &p in lane_pts.iter() {
                if let Some(last) = deduped.last_mut() {
                    if last.0 == p.0 {
                        *last = p;
                        continue;
                    }
                }
                deduped.push(p);
            }
            let mut prev_raw: Option<u32> = None;
            let mut prev_emitted: Option<u32> = None;
            for (raw_frame, value, curve) in deduped {
                if raw_frame >= frames && prev_raw.is_none() {
                    continue;
                }
                let (emitted_frame, ramp) = match (prev_raw, prev_emitted) {
                    (None, _) => (raw_frame, 0u32),
                    (Some(pr), Some(pe)) => {
                        if curve == 2 {
                            if raw_frame >= frames {
                                continue;
                            }
                            let f = if raw_frame > pe {
                                raw_frame
                            } else {
                                pe.saturating_add(1)
                            };
                            if f >= frames {
                                continue;
                            }
                            (f, 0u32)
                        } else {
                            let start = pr.max(pe.saturating_add(1));
                            let end = raw_frame.min(frames);
                            if start >= frames {
                                continue;
                            }
                            if end > start {
                                (start, end - start)
                            } else if raw_frame < frames && raw_frame > pe {
                                (raw_frame, 0u32)
                            } else {
                                continue;
                            }
                        }
                    }
                    _ => unreachable!(),
                };
                if autos.len() >= MAX_AUTOMATION {
                    return Err("automation limit 65536 exceeded".into());
                }
                autos.push(Auto {
                    frame: emitted_frame,
                    ramp,
                    value,
                    target,
                    param,
                    curve,
                });
                prev_raw = Some(raw_frame);
                prev_emitted = Some(emitted_frame);
            }
        }
        autos.sort_by_key(|a| (a.target, a.param, a.frame));

        Ok(Self {
            frames,
            channels,
            events,
            autos,
            fx,
            flags,
        })
    }

    pub fn pack(&self) -> Result<Vec<u8>, String> {
        let total = 32usize
            .checked_add(self.channels.len() * 64)
            .and_then(|x| x.checked_add(64))
            .and_then(|x| x.checked_add(self.events.len() * 32))
            .and_then(|x| x.checked_add(self.autos.len() * 16))
            .ok_or("HMP2 size overflow")?;
        if total > u32::MAX as usize {
            return Err("HMP2 byte limit exceeded".into());
        }
        let mut b = vec![0u8; total];
        b[..4].copy_from_slice(b"HMP2");
        put_u16(&mut b, 4, 1);
        put_u16(&mut b, 6, self.flags);
        put_u32(&mut b, 8, total as u32);
        put_u32(&mut b, 12, self.frames);
        put_u32(&mut b, 16, 48_000);
        put_u16(&mut b, 20, self.channels.len() as u16);
        put_u32(&mut b, 24, self.events.len() as u32);
        put_u32(&mut b, 28, self.autos.len() as u32);
        let mut o = 32;
        for c in &self.channels {
            put_u16(&mut b, o, c.preset);
            put_u16(&mut b, o + 2, c.flags);
            for (j, x) in [
                c.gain,
                c.pan,
                c.brightness,
                c.space,
                c.punch,
                c.drive,
                c.cutoff,
                c.resonance,
                c.sends[0],
                c.sends[1],
                c.sends[2],
                c.tune,
            ]
            .into_iter()
            .enumerate()
            {
                put_f32(&mut b, o + 4 + j * 4, x);
            }
            o += 64;
        }
        for (i, x) in self.fx.iter().enumerate() {
            put_f32(&mut b, o + i * 4, *x);
        }
        o += 64;
        for e in &self.events {
            put_u32(&mut b, o, e.frame);
            put_u32(&mut b, o + 4, e.length);
            put_f32(&mut b, o + 8, e.freq);
            put_f32(&mut b, o + 12, e.gain);
            put_u16(&mut b, o + 16, e.channel);
            put_u16(&mut b, o + 18, e.preset);
            put_u32(&mut b, o + 20, e.seed);
            o += 32;
        }
        for a in &self.autos {
            put_u32(&mut b, o, a.frame);
            put_u32(&mut b, o + 4, a.ramp);
            put_f32(&mut b, o + 8, a.value);
            put_u16(&mut b, o + 12, a.target);
            b[o + 14] = a.param;
            b[o + 15] = a.curve;
            o += 16;
        }
        Ok(b)
    }
}

pub(crate) mod sampler;
mod expression;
mod vibrato;

pub fn uses_samples(ir: &Value) -> bool {
    ir["channels"].as_array().is_some_and(|chs| chs.iter().any(|c| c["params"].get("sampler").is_some()))
}

pub fn sample_root() -> Option<std::path::PathBuf> {
    std::env::var_os("HEMIOLA_SAMPLES").filter(|p| !p.is_empty()).map(Into::into)
        .or_else(|| std::env::var_os("HOME").map(|p| std::path::PathBuf::from(p).join(".local/share/hemiola/samples")))
}

pub fn pack_project(ir: &Value) -> Result<Vec<u8>, String> {
    let mut resolved = crate::instruments::resolve(ir)?;
    unison::expand(&mut resolved)?;
    let ir = &resolved;
    let mut plan = RenderPlan::from_ir(ir)?;
    let motions=expression::prepare(ir,&mut plan)?;
    let planes = if uses_samples(ir) {
        let root = sample_root().ok_or("Set HEMIOLA_SAMPLES to your sample library")?;
        sampler::prepare(ir, &mut plan, &root, &motions)?
    } else {
        if ir["channels"].as_array().is_some_and(|cs|cs.iter().any(|c|c["params"].get("convolution").is_some())) { return Err("convolution requires a sampled channel".into()); }
        Vec::new()
    };
    let mut bytes = plan.pack()?;
    crate::routing::append(ir, &mut bytes)?;
    electronic::apply(ir, &mut bytes)?;
    if !planes.is_empty() {
        let frames=plan.frames as usize;
        let paged=frames*planes.len()>32_000_000;
        bytes[6] |= if paged {8}else{4};
        let table=bytes.len();
        let stride=if paged {frames.div_ceil(sampler::PAGE)}else{1};
        bytes.resize(table+plan.channels.len()*stride*4,0);
        for (index,pcm) in planes {
            let mut offsets=std::collections::HashMap::new();
            for (j,block) in pcm.0.iter().enumerate(){
                if paged && block.is_none(){continue;}
                if paged || j==0 {
                    let offset=bytes.len() as u32;
                    let entry=table+(index as usize*stride+j)*4;
                    if paged && let Some(data)=block {
                        let addr=std::sync::Arc::as_ptr(data);
                        if let Some(&prior)=offsets.get(&addr){put_u32(&mut bytes,entry,prior);continue;}
                        offsets.insert(addr,offset);
                    }
                    put_u32(&mut bytes,entry,offset);
                }
                let n=if paged {sampler::PAGE}else{sampler::PAGE.min(frames-j*sampler::PAGE)};
                if let Some(data)=block {for sample in &data[..n]{bytes.extend_from_slice(&sample.to_le_bytes());}}
                else {bytes.resize(bytes.len()+4*n,0);}
            }
        }
        let total = bytes.len().next_multiple_of(8);
        bytes.resize(total, 0);
        put_u32(&mut bytes, 8, total as u32);
    }
    Ok(bytes)
}

pub fn phase_preserving_info() -> Value {
    json!({
        "samplerKey": "spectral",
        "extension": ".s16le",
        "format": "headerless mono 48 kHz signed PCM16 little-endian (.s16le)",
        "sampleRate": 48_000,
        "channels": 1,
        "encoding": "s16le",
        "requiresSourceAudio": true,
        "independentSynthesis": false,
        "description": "Phase-preserving STFT processing of supplied mono 48 kHz PCM16LE audio; requires source audio and is not independent instrumental synthesis.",
        "pathPolicy": "relative regular file under sampleRoot; normal path components only; no traversal, absolute paths, or symlinks; bare \".s16le\" rejected",
        "allowedKeys": ["spectral", "floor", "cutoffHz"],
        "rejectedKeys": ["side", "noise", "width", "tilt", "gain"],
        "params": {
            "floor": {
                "default": 0.2,
                "range": [0.0, 10.0],
                "bypass": 0.0,
                "description": "Wiener-like spectral power gate p / (p + floor); 0 bypasses gating"
            },
            "cutoffHz": {
                "default": 11_200.0,
                "range": [100.0, 24_000.0],
                "note": "0 is rejected by validation; 24000 Hz still attenuates Nyquist by 1/sqrt(2) (~-3 dB)"
            }
        },
        "gain": {
            "source": "single trigger event gain (vel * clipGain * accent, optionally modified by groove.humanizeGain)",
            "range": [0.0, 1.25],
            "scale": "linear",
            "samplerGainKey": false
        },
        "trigger": {
            "count": 1,
            "note": "C4",
            "freqHz": 261.62558,
            "freqToleranceHz": 0.05,
            "tuneSemitones": 0.0,
            "lengthSemantics": "event frame sets start offset; output length = min(assetFrames, eventFrames, projectFrames - start)"
        },
        "synthMix": 0.0,
        "stft": {
            "fftSize": 2048,
            "hopSize": 256,
            "window": "periodic Hann",
            "overlapSum": 3.0,
            "prePostRoll": true
        },
        "limits": {
            "minBytes": 2,
            "byteAlignment": 2,
            "maxBytes": 64_000_000,
            "maxAssetFrames": 32_000_000,
            "maxProjectSpectralFrames": 64_000_000
        },
        "distinctionFromHsp1": {
            "hsp1": {
                "extension": ".hsp",
                "containsWaveform": false,
                "synthesis": "additive sinusoidal partial resynthesis (up to 48 partials/row) plus 8 stochastic residual envelopes",
                "allowedKeys": ["spectral", "side", "noise", "width", "tilt"],
                "maxBytes": 25_165_824,
                "maxRows": 90_000,
                "params": {
                    "side": ["left", "right"],
                    "noise": {"default": 0.6, "range": [0.0, 2.0]},
                    "width": {"default": 0.65, "range": [0.0, 1.0]},
                    "tilt": {"default": 0.0, "range": [-3.0, 3.0]}
                }
            },
            "summary": "HSP1 (.hsp) stores tracked sinusoidal partials and 8 residual envelopes with no waveform data (additive resynthesis). Phase-preserving .s16le processes supplied PCM16LE audio with STFT filtering and requires source audio."
        },
        "validationStage": "song_validate and song_script pack v2 plans and validate assets, paths, byte length, keys, parameter ranges and triggers. song_render reloads the assets and checks them again."
    })
}

pub fn capabilities(ir: &Value) -> Value {
    let resolved = crate::instruments::resolve(ir).ok();
    let ir = resolved.as_ref().unwrap_or(ir);
    let mut ignored = Vec::<String>::new();
    let mut ch_ids = BTreeMap::<String, u16>::new();
    let mut send_kinds = BTreeMap::<String, usize>::new();
    let mut seen_send_kinds = BTreeSet::<usize>::new();

    if let Some(ts) = ir.pointer("/meta/timeSig").and_then(Value::as_array) {
        let is_44 = ts.len() == 2 && ts[0].as_u64() == Some(4) && ts[1].as_u64() == Some(4);
        if !is_44 {
            ignored.push("meta.timeSig (HMP2 bar expansion currently assumes 4/4)".into());
        }
    }

    if let Some(sends) = ir.pointer("/mixer/sends").and_then(Value::as_array) {
        for send in sends {
            let sid = send.get("id").and_then(Value::as_str).unwrap_or("?");
            let stype = send.get("type").and_then(Value::as_str).unwrap_or("");
            let Some(kind) = send_kind(stype) else {
                ignored.push(format!(
                    "mixer.sends.{sid} (unsupported send type \"{stype}\")"
                ));
                continue;
            };
            send_kinds.insert(sid.to_string(), kind);
            if !seen_send_kinds.insert(kind) {
                ignored.push(format!(
                    "mixer.sends.{sid} (duplicate {stype} send; HMP2 has one {stype} bus)"
                ));
                continue;
            }
            let supported = supported_send_keys(kind);
            if let Some(p) = send.get("params").and_then(Value::as_object) {
                for (key, val) in p {
                    if !val.is_null() && !supported.contains(&key.as_str()) {
                        ignored.push(format!("mixer.sends.{sid}.params.{key}"));
                    }
                }
            }
            if let Some(obj) = send.as_object() {
                for (key, val) in obj {
                    if !val.is_null()
                        && !["id", "type", "params", "name", "mute", "solo"].contains(&key.as_str())
                        && !supported.contains(&key.as_str())
                    {
                        ignored.push(format!("mixer.sends.{sid}.params.{key}"));
                    }
                }
            }
        }
    }

    if let Some(channels) = ir.get("channels").and_then(Value::as_array) {
        for (i, ch) in channels.iter().enumerate() {
            let id = ch
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or("<unknown>");
            ch_ids.insert(id.to_string(), i as u16);
            if let Some(g) = ch.get("groove").and_then(Value::as_object) {
                for (key, val) in g {
                    if !val.is_null()
                        && !["swing", "humanize", "humanizeGain"].contains(&key.as_str())
                    {
                        ignored.push(format!("channels.{id}.groove.{key}"));
                    }
                }
            }
            if let Some(p) = ch.get("params").and_then(Value::as_object) {
                for (key, val) in p {
                    if !val.is_null()
                        && ![
                            "brightness",
                            "space",
                            "punch",
                            "drive",
                            "cutoff",
                            "resonance",
                            "tune",
                            "tuneSemitones",
                            "unison", "autoPan", "filterMode", "sidechain", "attack", "decay", "sustain", "release", "delay", "delayFeedback", "delayMix", "sampler", "expression", "convolution",
                        ]
                        .contains(&key.as_str())
                    {
                        ignored.push(format!("channels.{id}.params.{key}"));
                    }
                }
            }
            if let Some(s) = ch.get("sends").and_then(Value::as_object) {
                for (send_id, val) in s {
                    if val.as_f64().is_some_and(|x| x != 0.0) && !send_kinds.contains_key(send_id) {
                        ignored.push(format!("channels.{id}.sends.{send_id}"));
                    }
                }
            }
            if let Some(g_db) = ch.get("gainDb").and_then(Value::as_f64) {
                let g = db(g_db);
                if !g.is_finite() || !(0.0..=2.0).contains(&g) {
                    ignored.push(format!(
                        "channels.{id}.gainDb (converts outside HMP2 0..2)"
                    ));
                }
            }
        }
    }
    ignored.extend(crate::routing::ignored(ir));

    if let Some(master) = ir.pointer("/mixer/master").and_then(Value::as_object) {
        if let Some(g_db) = master.get("gainDb").and_then(Value::as_f64) {
            let g = db(g_db);
            if !g.is_finite() || !(0.0..=2.0).contains(&g) {
                ignored.push("mixer.master.gainDb (converts outside HMP2 0..2)".into());
            }
        }
        if let Some(c_db) = master.get("ceilingDb").and_then(Value::as_f64) {
            let c = db(c_db);
            if !c.is_finite() || !(0.5..=0.98).contains(&c) {
                ignored.push("mixer.master.ceilingDb (clamped to HMP2 0.5..0.98)".into());
            }
        }
        if let Some(comp) = master.get("comp").and_then(Value::as_object) {
            for (key, val) in comp {
                if !val.is_null()
                    && ![
                        "threshDb",
                        "thresholdDb",
                        "threshold",
                        "ratio",
                        "bypass",
                        "enabled",
                    ]
                    .contains(&key.as_str())
                {
                    ignored.push(format!("mixer.master.comp.{key}"));
                }
            }
        }
        for (key, val) in master {
            if !val.is_null()
                && !["gainDb", "ceilingDb", "comp", "fade", "bypassComp"].contains(&key.as_str())
            {
                ignored.push(format!("mixer.master.{key}"));
            }
        }
    }

    if let Some(lanes) = ir.get("automation").and_then(Value::as_array) {
        for lane in lanes {
            let target = lane.get("target").and_then(Value::as_str).unwrap_or("");
            if resolve_auto_target(target, &ch_ids, &send_kinds).is_none() {
                ignored.push(format!("automation target {target}"));
            }
            if let Some(points) = lane.get("points").and_then(Value::as_array) {
                if points.iter().any(|p| {
                    p.get("ramp")
                        .and_then(Value::as_f64)
                        .is_some_and(|x| x > 0.0)
                }) {
                    ignored.push(format!("automation ramp for {target}"));
                }
            }
        }
    }

    ignored.sort();
    ignored.dedup();
    json!({
        "format": "HMP2",
        "version": if crate::routing::extended(ir) {2} else {1},
        "sampleRate": 48000,
        "limits": {
            "channels": [1, 256], "voices":1024, "buses":128, "sampleBlockFrames":4096,
            "events": MAX_EVENTS,
            "automation": MAX_AUTOMATION,
            "frames": MAX_FRAMES
        },
        "supported": [
            "16 base instruments, 96 variants, 7 acoustic instruments, HSP1 additive resynthesis, SF2, SFZ regions, convolution, expression (articulation, phrasing, sampler vibrato), PCM16 WAV sample zones, slices, loops, reverse and synthMix",
            "phase-preserving .s16le STFT processing of supplied mono 48 kHz PCM16LE audio (floor, cutoffHz; distinct from HSP1 additive resynthesis)",
            "channel ADSR and echo, nested stereo buses with lowpass, drive and compressor",
            "channel mute/solo/gain/pan/macros/cutoff/resonance/tune/sends",
            "playlist repeat/transpose/gain/mute and deterministic bridge-compatible groove (swing/humanize/humanizeGain/accent)",
            "deterministic event seeds",
            "reverb/delay/chorus FxConfig send parameters (including delay timeBeats) and returns",
            "master gainDb/ceilingDb/comp threshDb/ratio/bypass/fade",
            "automation gain/gainDb/pan/cutoff/resonance/brightness/space/punch/drive/sends/master/send FX with linear/exp/step ramps"
        ],
        "phasePreserving": phase_preserving_info(),
        "ignored": ignored
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rd_u16(b: &[u8], o: usize) -> u16 {
        u16::from_le_bytes(b[o..o + 2].try_into().unwrap())
    }
    fn rd_u32(b: &[u8], o: usize) -> u32 {
        u32::from_le_bytes(b[o..o + 4].try_into().unwrap())
    }
    fn rd_f32(b: &[u8], o: usize) -> f32 {
        f32::from_le_bytes(b[o..o + 4].try_into().unwrap())
    }

    #[test]
    fn packs_deterministic_hmp2_expands_repeat_without_double_gain() {
        let ir = json!({
            "irVersion": 1,
            "meta": {"title": "fixture", "tempo": 120, "bars": 2, "durationSec": 4.0},
            "channels": [{"id": "bass", "synth": "pluck", "gainDb": -6, "pan": -0.25, "sends": {}}],
            "patterns": {"p": {"bars": 1, "notes": [{"ch": "bass", "beat": 0, "dur": 0.5, "midi": 48, "freq": 0, "vel": 0.8}]}},
            "playlist": [{"pattern": "p", "bar": 0, "repeat": 2, "transpose": 12, "gainDb": -3}]
        });
        let a = pack_project(&ir).unwrap();
        let b = pack_project(&ir).unwrap();
        assert_eq!(a, b);
        assert_eq!(&a[..4], b"HMP2");
        assert_eq!(rd_u32(&a, 8) as usize, a.len());
        assert_eq!(rd_u32(&a, 12), 192_000);
        assert_eq!(rd_u32(&a, 24), 2);
        assert_eq!(rd_u16(&a, 32), 8);
        let ch_gain = rd_f32(&a, 36);
        assert!((ch_gain - db(-6.0) as f32).abs() < 1e-6);
        let ev0_off = 32 + 64 + 64;
        let ev0_gain = rd_f32(&a, ev0_off + 12);
        assert!((ev0_gain - (0.8 * db(-3.0)) as f32).abs() < 1e-6);
        assert_eq!(rd_u32(&a, ev0_off + 32), 96_000);
    }

    #[test]
    fn rejects_expansion_and_reports_ignored_features() {
        let ir = json!({
            "irVersion": 1,
            "meta": {"title": "x", "tempo": 120, "bars": 1, "durationSec": 1},
            "channels": [{"id": "x", "synth": "pluck"}],
            "patterns": {"p": {"bars": 1, "notes": [{"ch": "x", "beat": 0, "dur": 0.25, "midi": 60, "freq": 0, "vel": 1}]}},
            "playlist": [{"pattern": "p", "bar": 0, "repeat": 65537}]
        });
        assert!(pack_project(&ir).is_err());
        assert!(capabilities(&ir)["ignored"].as_array().unwrap().is_empty());
    }

    #[test]
    fn voice_65_does_not_replace_the_first_note() {
        let mut ir=json!({"irVersion":1,"meta":{"title":"pool","tempo":120,"bars":1,"durationSec":0.1},
            "channels":[{"id":"a","synth":"bell"}],
            "patterns":{"p":{"bars":1,"notes":[]}},
            "playlist":[{"pattern":"p","bar":0}]});
        let notes=ir["patterns"]["p"]["notes"].as_array_mut().unwrap();
        for i in 0..65 {
            notes.push(json!({"ch":"a","beat":0,"dur":0.25,"midi":60,"freq":440,"vel":if i==0 {0.8}else{0.00001}}));
        }
        let plan=pack_project(&ir).unwrap();
        assert_eq!(rd_u32(&plan,24),65);
        let mut cache=crate::engine::Premaster::default();
        let mix=crate::engine::render_cached(&plan,-1,Some(&mut cache)).unwrap();
        assert!(mix.peak>0.01);
        assert!(!cache.reused);
        ir["mixer"]=json!({"master":{"gainDb":-3,"ceilingDb":-2}});
        let changed=pack_project(&ir).unwrap();
        let warm=crate::engine::render_cached(&changed,-1,Some(&mut cache)).unwrap();
        assert!(cache.reused);
        assert_ne!(warm.pcm,mix.pcm);
        assert_eq!(warm.pcm,crate::engine::render_packed(&changed,-1).unwrap().pcm);
        ir["patterns"]["p"]["notes"][0]["vel"]=json!(0.4);
        crate::engine::render_cached(&pack_project(&ir).unwrap(),-1,Some(&mut cache)).unwrap();
        assert!(!cache.reused);
    }

    #[test]
    fn sparse_page_boundaries_and_validation() {
        let ir=json!({"irVersion":1,"meta":{"title":"page","tempo":120,"bars":1,"durationSec":0.25},
            "channels":[{"id":"a","synth":"bell"}],"patterns":{},"playlist":[],"automation":[]});
        let mut dense=pack_project(&ir).unwrap();
        let mut sparse=dense.clone();
        let table=dense.len();
        dense[6]|=4;
        sparse[6]|=8;
        dense.resize(table+4+12000*4,0);
        sparse.resize(table+12+2*4096*4,0);
        put_u32(&mut dense,table,(table+4) as u32);
        put_u32(&mut sparse,table,(table+12) as u32);
        put_u32(&mut sparse,table+8,(table+12+4096*4) as u32);
        for i in [4095,8192,11921] {
            put_f32(&mut dense,table+4+i*4,0.25);
            put_f32(&mut sparse,table+12+(if i<4096 {i}else{i-4096})*4,0.25);
        }
        for bytes in [&mut dense,&mut sparse] {
            bytes.resize(bytes.len().next_multiple_of(8),0);
            let len=bytes.len() as u32;
            put_u32(bytes,8,len);
        }
        let render=|b:&[u8]| crate::engine::render_packed(b,-1);
        let reference=render(&dense).unwrap();
        assert!(reference.peak>0.);
        assert_eq!(render(&sparse).unwrap().pcm,reference.pcm);
        put_u32(&mut sparse,table+4,u32::MAX);
        assert!(render(&sparse).is_err());
        put_u32(&mut sparse,table+4,0);
        put_f32(&mut sparse,table+12,f32::NAN);
        assert!(render(&sparse).is_err());
    }

    #[test]
    fn minimal_project_has_no_ignored_capabilities() {
        let ir = json!({
            "irVersion": 1,
            "meta": {"title": "minimal", "tempo": 120, "bars": 1, "durationSec": 2},
            "channels": [{"id": "tone", "synth": "bell"}],
            "patterns": {},
            "playlist": [],
            "automation": []
        });
        assert!(capabilities(&ir)["ignored"].as_array().unwrap().is_empty());
        assert!(pack_project(&ir).is_ok());
    }

    #[test]
    fn applies_groove_swing_humanize_and_accent_like_bridge() {
        let ir = json!({
            "irVersion": 1,
            "meta": {"title": "groove", "tempo": 120, "bars": 1, "durationSec": 2.0, "swing": 0.1},
            "channels": [{
                "id": "hat",
                "synth": "hat",
                "gainDb": -6,
                "groove": {"swing": 0.25, "humanize": 0.005, "humanizeGain": 0.2}
            }],
            "patterns": {"p": {"bars": 1, "notes": [
                {"ch": "hat", "beat": 0.0, "dur": 0.25, "midi": null, "freq": 0, "vel": 0.8, "accent": false},
                {"ch": "hat", "beat": 0.5, "dur": 0.25, "midi": null, "freq": 0, "vel": 0.8, "accent": true}
            ]}},
            "playlist": [{"pattern": "p", "bar": 0, "repeat": 1}]
        });
        let caps = capabilities(&ir);
        assert!(caps["ignored"].as_array().unwrap().is_empty());
        let buf = pack_project(&ir).unwrap();
        let ev_off = 32 + 64 + 64;
        let seed = hash_seed("hat");
        let r1_0 = unit(seed, 0, 48271, 0);
        let start0 = (0.0 + (r1_0 * 2.0 - 1.0) * 0.005).max(0.0);
        let r2_0 = unit(seed, 0, 69621, 12345);
        let gain0 = clamp(0.8 * (1.0 + (r2_0 * 2.0 - 1.0) * 0.2), 0.001, 1.25);

        let r1_1 = unit(seed, 1, 48271, 0);
        let start1 = 0.25 + 0.25 * (2.0 / 8.0) + (r1_1 * 2.0 - 1.0) * 0.005;
        let r2_1 = unit(seed, 1, 69621, 12345);
        let gain1 = clamp(0.8 * 1.25 * (1.0 + (r2_1 * 2.0 - 1.0) * 0.2), 0.001, 1.25);

        assert_eq!(rd_u32(&buf, ev_off), (start0 * SAMPLE_RATE).floor() as u32);
        assert!((rd_f32(&buf, ev_off + 12) - gain0 as f32).abs() < 1e-6);
        assert_eq!(
            rd_u32(&buf, ev_off + 32),
            (start1 * SAMPLE_RATE).floor() as u32
        );
        assert!((rd_f32(&buf, ev_off + 32 + 12) - gain1 as f32).abs() < 1e-6);
    }

    #[test]
    fn maps_sends_master_comp_ceiling_and_flags() {
        let ir = json!({
            "irVersion": 1,
            "meta": {"title": "mix", "tempo": 110, "bars": 2, "durationSec": 4.0},
            "mixer": {
                "master": {"gainDb": -3, "ceilingDb": -1, "comp": {"threshDb": -10, "ratio": 4, "bypass": true}},
                "sends": [
                    {"id": "verb", "type": "reverb", "params": {"decay": 2.2, "damp": 0.6, "predelayMs": 20, "return": 0.8}},
                    {"id": "echo", "type": "delay", "params": {"timeBeats": 0.75, "feedback": 0.45, "cutoff": 3200}},
                    {"id": "verb2", "type": "reverb", "params": {"decay": 4.0}},
                    {"id": "ch", "type": "chorus", "params": {"rate": 1.2, "depth": 0.8, "mix": 0.6, "return": 0.5}}
                ],
                "buses": []
            },
            "channels": [{
                "id": "lead",
                "synth": "fm_lead",
                "mute": true,
                "solo": true,
                "gainDb": -6,
                "sends": {"verb": 0.3, "verb2": 0.2, "echo": 0.25, "ch": 0.4},
                "params": {"cutoff": 1800, "drive": 0.3, "tune": -2, "attack": 0.05}
            }],
            "patterns": {},
            "playlist": [],
            "automation": []
        });
        let buf = pack_project(&ir).unwrap();
        assert_eq!(rd_u16(&buf, 6), 1 | 2);
        assert_eq!(rd_u16(&buf, 32), 6);
        assert_eq!(rd_u16(&buf, 34), 1 | 2 | 4 | 8);
        assert!((rd_f32(&buf, 32 + 36) - 0.5).abs() < 1e-6);
        assert!((rd_f32(&buf, 32 + 40) - 0.25).abs() < 1e-6);
        assert!((rd_f32(&buf, 32 + 44) - 0.4).abs() < 1e-6);
        assert!((rd_f32(&buf, 32 + 48) - (-2.0)).abs() < 1e-6);
        let fx_off = 32 + 64;
        assert!((rd_f32(&buf, fx_off) - 2.2).abs() < 1e-6);
        assert!((rd_f32(&buf, fx_off + 4) - 0.6).abs() < 1e-6);
        assert!((rd_f32(&buf, fx_off + 8) - 20.0).abs() < 1e-6);
        assert!((rd_f32(&buf, fx_off + 12) - 0.8).abs() < 1e-6);
        let expected_delay = (0.75 * 60_000.0 / 110.0) as f32;
        assert!((rd_f32(&buf, fx_off + 16) - expected_delay).abs() < 1e-3);
        assert!((rd_f32(&buf, fx_off + 20) - 0.45).abs() < 1e-6);
        assert!((rd_f32(&buf, fx_off + 32) - 1.2).abs() < 1e-6);
        assert!((rd_f32(&buf, fx_off + 36) - 0.8).abs() < 1e-6);
        assert!((rd_f32(&buf, fx_off + 40) - 0.6).abs() < 1e-6);
        assert!((rd_f32(&buf, fx_off + 44) - 0.5).abs() < 1e-6);
        assert!((rd_f32(&buf, fx_off + 48) - db(-3.0) as f32).abs() < 1e-6);
        assert!((rd_f32(&buf, fx_off + 52) - (-10.0)).abs() < 1e-6);
        assert!((rd_f32(&buf, fx_off + 56) - 4.0).abs() < 1e-6);
        assert!((rd_f32(&buf, fx_off + 60) - db(-1.0) as f32).abs() < 1e-6);

        let ignored = capabilities(&ir)["ignored"].as_array().unwrap().clone();
        assert_eq!(rd_u16(&buf,4),2);
        assert_eq!(rd_f32(&buf,fx_off+28),3200.0);
        assert_eq!(rd_f32(&buf,fx_off+64+4),0.05);
        assert!(!ignored.iter().any(|v| matches!(v.as_str(),Some("mixer.sends.echo.params.cutoff" | "channels.lead.params.attack"))));
        assert!(ignored
            .iter()
            .any(|v| v.as_str().unwrap_or("").contains("mixer.sends.verb2")));
        assert!(!ignored
            .iter()
            .any(|v| v.as_str().unwrap_or("").contains("master.gainDb")));
        assert!(!ignored
            .iter()
            .any(|v| v.as_str().unwrap_or("").contains("master.ceilingDb")));
        assert!(!ignored
            .iter()
            .any(|v| v.as_str().unwrap_or("").contains("channels.lead.params.cutoff")));
    }

    #[test]
    fn maps_automation_ramps_db_gain_and_strict_ordering() {
        let ir = json!({
            "irVersion": 1,
            "meta": {"title": "auto", "tempo": 120, "bars": 8, "durationSec": 16.0},
            "mixer": {"sends": [{"id": "echo", "type": "delay"}]},
            "channels": [
                {"id": "pad", "preset": "fm_warm_pad"},
                {"id": "lead", "preset": "fm_lead"}
            ],
            "patterns": {},
            "playlist": [],
            "automation": [
                {"target": "pad.cutoff", "points": [
                    {"bar": 0, "val": 900, "curve": "linear"},
                    {"bar": 4, "val": 2600, "curve": "exp"},
                    {"bar": 8, "val": 1300, "curve": "linear"}
                ]},
                {"target": "lead.gain", "points": [
                    {"bar": 2, "val": -9},
                    {"bar": 6, "val": -4}
                ]},
                {"target": "echo.feedback", "points": [
                    {"bar": 0, "val": 0.2},
                    {"bar": 4, "val": 0.6, "curve": "step"}
                ]}
            ]
        });
        assert!(capabilities(&ir)["ignored"].as_array().unwrap().is_empty());
        let buf = pack_project(&ir).unwrap();
        // Filter insert flag auto-enabled on pad (channel 0) due to cutoff automation.
        assert_eq!(rd_u16(&buf, 34), 4);
        assert_eq!(rd_u32(&buf, 28), 7);
        let auto_off = 32 + 2 * 64 + 64;
        // Pad cutoff: 3 strictly increasing points (0, 1, 384000) with exp ramp to bar 4 and linear ramp to bar 8.
        assert_eq!(rd_u16(&buf, auto_off + 12), 0);
        assert_eq!(buf[auto_off + 14], 2);
        assert_eq!(rd_u32(&buf, auto_off), 0);
        assert_eq!(rd_u32(&buf, auto_off + 4), 0);
        assert_eq!(rd_u32(&buf, auto_off + 16), 1);
        assert_eq!(rd_u32(&buf, auto_off + 16 + 4), 384_000 - 1);
        assert_eq!(buf[auto_off + 16 + 15], 1);
        assert_eq!(rd_u32(&buf, auto_off + 32), 384_000);
        assert_eq!(rd_u32(&buf, auto_off + 32 + 4), 384_000);
        // Lead gain: dB converted (-9 dB, -4 dB).
        let lead_off = auto_off + 3 * 16;
        assert_eq!(rd_u16(&buf, lead_off + 12), 1);
        assert_eq!(buf[lead_off + 14], 0);
        assert!((rd_f32(&buf, lead_off + 8) - db(-9.0) as f32).abs() < 1e-6);
        assert!((rd_f32(&buf, lead_off + 16 + 8) - db(-4.0) as f32).abs() < 1e-6);
        // Echo feedback mapped to master param 17 with step at bar 4.
        let echo_off = lead_off + 2 * 16;
        assert_eq!(rd_u16(&buf, echo_off + 12), u16::MAX);
        assert_eq!(buf[echo_off + 14], 17);
        assert_eq!(rd_u32(&buf, echo_off + 16), 384_000);
        assert_eq!(rd_u32(&buf, echo_off + 16 + 4), 0);
        assert_eq!(buf[echo_off + 16 + 15], 2);
    }

    #[test]
    fn capabilities_exposes_phase_preserving_contract() {
        let ir = json!({
            "irVersion": 1,
            "meta": {"title": "pp", "tempo": 120, "bars": 1, "durationSec": 1.0},
            "channels": [{"id": "c", "preset": "bell"}],
            "patterns": {},
            "playlist": [],
            "automation": []
        });
        let caps = capabilities(&ir);
        let pp = &caps["phasePreserving"];
        assert_eq!(pp["extension"], ".s16le");
        assert_eq!(pp["sampleRate"], 48_000);
        assert_eq!(pp["channels"], 1);
        assert_eq!(pp["requiresSourceAudio"], true);
        assert_eq!(pp["independentSynthesis"], false);
        assert_eq!(pp["allowedKeys"], json!(["spectral", "floor", "cutoffHz"]));
        assert_eq!(pp["params"]["floor"]["default"], 0.2);
        assert_eq!(pp["params"]["floor"]["range"], json!([0.0, 10.0]));
        assert_eq!(pp["params"]["cutoffHz"]["default"], 11_200.0);
        assert_eq!(pp["params"]["cutoffHz"]["range"], json!([100.0, 24_000.0]));
        assert_eq!(pp["gain"]["range"], json!([0.0, 1.25]));
        assert_eq!(pp["gain"]["samplerGainKey"], false);
        assert_eq!(pp["limits"]["maxBytes"], 64_000_000);
        assert_eq!(pp["limits"]["maxAssetFrames"], 32_000_000);
        assert_eq!(pp["limits"]["maxProjectSpectralFrames"], 64_000_000);
        assert_eq!(pp["stft"]["fftSize"], 2048);
        assert_eq!(pp["stft"]["hopSize"], 256);
        assert_eq!(pp["stft"]["overlapSum"], 3.0);
        assert_eq!(pp["distinctionFromHsp1"]["hsp1"]["extension"], ".hsp");
        assert_eq!(pp["distinctionFromHsp1"]["hsp1"]["containsWaveform"], false);
        assert_eq!(pp["distinctionFromHsp1"]["hsp1"]["maxBytes"], 25_165_824);
    }
}

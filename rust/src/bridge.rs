//! Temporary bridge: ProjectIR v1 -> legacy v1 Song JSON (events for render_events v1).
//! S2 will render the IR directly through the stereo/mixer engine. Until then this bridge
//! maps channels to the 4 v1 timbres, expands patterns/playlist, applies channel params and
//! deterministic groove; sends/buses/automation/master are validated but not yet audible here.
use serde_json::{json, Map, Value};
use std::collections::HashMap;

fn num(v: &Value, key: &str, def: f64) -> f64 {
    v.get(key).and_then(Value::as_f64).filter(|x| x.is_finite()).unwrap_or(def)
}
fn clamp(v: f64, lo: f64, hi: f64) -> f64 { v.max(lo).min(hi) }
fn db_to_lin(db: f64) -> f64 { 10f64.powf(db / 20.0) }

fn hash_seed(text: &str) -> u64 {
    let mut h: u64 = 1;
    for b in text.as_bytes() {
        h = (h * 31 + *b as u64) % 2_147_483_647;
    }
    h
}

fn unit(seed: u64, idx: u64, mul: u64, add: u64) -> f64 {
    ((seed + (idx + 1).wrapping_mul(mul).wrapping_add(add)) % 2_147_483_647) as f64 / 2_147_483_647.0
}

pub(crate) fn timbre_for(ch: &Value) -> u32 {
    let s = ["synth", "preset"]
        .iter()
        .find_map(|k| ch.get(*k).and_then(Value::as_str))
        .unwrap_or("")
        .to_lowercase();
    if s.contains("pluck") || s.contains("bass") || s.contains("arp") || s.contains("sub") || s.contains("guitar") || s.contains("harp") {
        1
    } else if s.contains("kick") || s.contains("drum") || s.contains("tom") || s.contains("perc") {
        2
    } else if s.contains("hat") || s.contains("noise") || s.contains("snare") || s.contains("clap") || s.contains("shaker") || s.contains("cymbal") {
        3
    } else {
        0
    }
}

struct ChannelCtx {
    timbre: u32,
    gain: f64,
    swing: f64,
    humanize: f64,
    humanize_gain: f64,
    fx: Map<String, Value>,
}

fn channel_ctx(ch: &Value, meta_swing: f64) -> ChannelCtx {
    let params = ch.get("params").and_then(Value::as_object);
    let mut fx = Map::new();
    if let Some(p) = params {
        let specs = [
            ("attack", 0.0, 5.0), ("decay", 0.01, 5.0), ("sustain", 0.0, 1.0), ("release", 0.01, 5.0),
            ("cutoff", 0.0, 20000.0), ("delay", 0.0, 2.0), ("delayFeedback", 0.0, 0.9), ("delayMix", 0.0, 1.0),
        ];
        for (k, lo, hi) in specs {
            if let Some(v) = p.get(k).and_then(Value::as_f64).filter(|x| x.is_finite()) {
                fx.insert(k.into(), json!(clamp(v, lo, hi)));
            }
        }
    }
    let groove = ch.get("groove").and_then(Value::as_object);
    let g = |k: &str, def: f64| groove.and_then(|m| m.get(k)).and_then(Value::as_f64).filter(|x| x.is_finite()).unwrap_or(def);
    let swing = groove.and_then(|m| m.get("swing")).and_then(Value::as_f64).filter(|x| x.is_finite()).unwrap_or(meta_swing);
    ChannelCtx {
        timbre: timbre_for(ch),
        gain: db_to_lin(num(ch, "gainDb", 0.0)),
        swing: clamp(swing, 0.0, 0.5),
        humanize: clamp(g("humanize", 0.0), 0.0, 0.25),
        humanize_gain: clamp(g("humanizeGain", 0.0), 0.0, 1.0),
        fx,
    }
}

/// Expand a validated ProjectIR v1 into legacy Song JSON (title/tempo/durationSec/events).
pub fn ir_to_song(ir: &Value) -> Result<Value, String> {
    crate::ir::validate(ir).map_err(|e| e.into_iter().map(|x| x.to_string()).collect::<Vec<_>>().join("\n"))?;
    let meta = ir.get("meta").ok_or("IR missing meta")?;
    let title = meta.get("title").and_then(Value::as_str).unwrap_or("Untitled");
    let tempo = num(meta, "tempo", 120.0);
    if !(tempo > 0.0) { return Err("IR meta.tempo must be > 0".into()); }
    let duration_sec = num(meta, "durationSec", 0.0);
    if !(duration_sec > 0.0) { return Err("IR meta.durationSec must be > 0".into()); }
    let meta_swing = num(meta, "swing", 0.0);
    let sec_per_beat = 60.0 / tempo;
    let sec_per_cycle = sec_per_beat * 4.0;

    let mut channels: HashMap<String, Value> = HashMap::new();
    if let Some(arr) = ir.get("channels").and_then(Value::as_array) {
        for ch in arr {
            if let Some(id) = ch.get("id").and_then(Value::as_str) {
                channels.insert(id.to_string(), ch.clone());
            }
        }
    }
    let empty_patterns = Map::new();
    let patterns = ir.get("patterns").and_then(Value::as_object).unwrap_or(&empty_patterns);

    let mut events: Vec<Value> = Vec::new();
    let mut ev_idx: HashMap<String, u64> = HashMap::new();
    let mut playlist = ir.get("playlist").and_then(Value::as_array).cloned().unwrap_or_default();
    playlist.sort_by(|a, b| {
        num(a, "bar", 0.0).partial_cmp(&num(b, "bar", 0.0)).unwrap_or(std::cmp::Ordering::Equal)
    });

    for clip in &playlist {
        if clip.get("mute").and_then(Value::as_bool).unwrap_or(false) { continue; }
        let pname = clip.get("pattern").and_then(Value::as_str).ok_or("playlist clip missing pattern")?;
        let pat = patterns.get(pname).ok_or_else(|| format!("unknown pattern: {pname}"))?;
        let pat_bars = num(pat, "bars", 1.0).max(1.0);
        let notes = pat.get("notes").and_then(Value::as_array).cloned().unwrap_or_default();
        let bar0 = num(clip, "bar", 0.0);
        let repeat = clip.get("repeat").map(|v| v.as_u64().filter(|x| *x > 0)
            .ok_or("playlist.repeat must be a positive JSON integer")).transpose()?.unwrap_or(1);
        let transpose = clip.get("transpose").map(|v| v.as_i64()
            .ok_or("playlist.transpose must be a JSON integer")).transpose()?.unwrap_or(0) as f64;
        let clip_gain = db_to_lin(num(clip, "gainDb", 0.0));
        let projected = (notes.len() as u64).checked_mul(repeat).ok_or("expanded event count overflow")?;
        if projected > 65_536 || events.len() as u64 + projected > 65_536 {
            return Err("expanded event limit 65536 exceeded".into());
        }

        for r in 0..repeat {
            let rep_off_beats = r as f64 * pat_bars * 4.0;
            for n in &notes {
                let ch_id = n.get("ch").and_then(Value::as_str).ok_or("note missing ch")?;
                let ch = channels.get(ch_id).ok_or_else(|| format!("note references unknown channel: {ch_id}"))?;
                let ctx = channel_ctx(ch, meta_swing);
                let beat = bar0 * 4.0 + rep_off_beats + num(n, "beat", 0.0);
                let start0 = beat * sec_per_beat;
                if start0 >= duration_sec { continue; }
                let dur = num(n, "dur", 0.25) * sec_per_beat;
                let vel = clamp(num(n, "vel", 0.85), 0.0, 1.0);
                let accent = if n.get("accent").and_then(Value::as_bool).unwrap_or(false) { 1.25 } else { 1.0 };
                let freq = match n.get("midi").and_then(Value::as_f64) {
                    Some(midi) => 440.0 * 2f64.powf((midi + transpose - 69.0) / 12.0),
                    None => {
                        let f = n.get("freq").and_then(Value::as_f64).unwrap_or(0.0);
                        if f > 0.0 && transpose != 0.0 { f * 2f64.powf(transpose / 12.0) } else { f }
                    }
                };
                let mut gain = vel * ctx.gain * clip_gain * accent;
                if !(gain > 0.0) { continue; }

                let seed = hash_seed(ch_id);
                let idx = *ev_idx.get(ch_id).unwrap_or(&0);
                let mut start = start0;
                if ctx.swing > 0.0 {
                    let pos = ((start / sec_per_cycle) % 1.0 + 1.0) % 1.0;
                    let eighth = pos * 8.0;
                    if (eighth.floor() as i64) % 2 == 1 {
                        start += ctx.swing * (sec_per_cycle / 8.0);
                    }
                }
                if ctx.humanize > 0.0 {
                    let r1 = unit(seed, idx, 48271, 0);
                    start += (r1 * 2.0 - 1.0) * ctx.humanize;
                }
                if start < 0.0 { start = 0.0; }
                if start >= duration_sec { continue; }
                if ctx.humanize_gain > 0.0 {
                    let r2 = unit(seed, idx, 69621, 12345);
                    gain *= 1.0 + (r2 * 2.0 - 1.0) * ctx.humanize_gain;
                    gain = gain.max(0.001);
                }
                ev_idx.insert(ch_id.to_string(), idx + 1);

                let mut ev = Map::new();
                ev.insert("start".into(), json!(start));
                ev.insert("dur".into(), json!(dur));
                ev.insert("freq".into(), json!(freq));
                ev.insert("gain".into(), json!(gain));
                ev.insert("timbre".into(), json!(ctx.timbre));
                ev.insert("track".into(), json!(ch_id));
                for (k, v) in &ctx.fx {
                    ev.insert(k.clone(), v.clone());
                }
                events.push(Value::Object(ev));
            }
        }
    }
    events.sort_by(|a, b| {
        num(a, "start", 0.0).partial_cmp(&num(b, "start", 0.0)).unwrap_or(std::cmp::Ordering::Equal)
    });
    Ok(json!({
        "title": title,
        "tempo": tempo,
        "durationSec": duration_sec,
        "events": events,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bridges_patterns_playlist_transpose_and_gain() {
        let ir = json!({
            "irVersion": 1,
            "meta": {"title":"T","tempo":120,"timeSig":[4,4],"bars":2,"durationSec":4.0,"swing":0},
            "mixer": {"master":{"gainDb":0,"ceilingDb":-1},"sends":[],"buses":[]},
            "channels": [
                {"id":"bass","synth":"pluck","gainDb":0,"pan":0,"sends":{},"params":{"cutoff":1200}},
                {"id":"kick","synth":"kick","gainDb":0,"pan":0,"sends":{}}
            ],
            "patterns": {
                "p": {"bars":1,"notes":[
                    {"ch":"bass","beat":0,"dur":0.5,"midi":48,"freq":0,"vel":0.8,"accent":false},
                    {"ch":"kick","beat":0,"dur":0.25,"midi":null,"freq":0,"vel":0.9,"accent":false}
                ]}
            },
            "playlist": [
                {"pattern":"p","bar":0,"repeat":2,"transpose":2,"gainDb":-6,"mute":false},
                {"pattern":"p","bar":2,"repeat":1,"transpose":0,"gainDb":0,"mute":true}
            ],
            "automation": []
        });
        let song = ir_to_song(&ir).unwrap();
        let evs = song["events"].as_array().unwrap();
        assert_eq!(evs.len(), 4); // 2 notes * 2 repeats; muted clip skipped
        assert_eq!(evs[0]["timbre"], 1);
        assert_eq!(evs[0]["cutoff"], 1200.0);
        assert!((evs[0]["freq"].as_f64().unwrap() - 146.8323839587038).abs() < 1e-6); // midi 50 (C#3)
        assert!(evs.iter().any(|e| e["timbre"] == 2 && e["freq"] == 0.0));
    }
}

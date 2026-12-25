use serde_json::{Map, Value};
use std::collections::BTreeMap;

const MAX_BUSES: usize = 128;
const MASTER_INDEX: u32 = u32::MAX;
const DEFAULT_DELAY_FEEDBACK: f32 = 0.35;
const DEFAULT_DELAY_MIX: f32 = 0.3;
const DEFAULT_COMP_THRESH_DB: f64 = -12.0;
const DEFAULT_COMP_RATIO: f64 = 3.0;
const SUPPORTED_INSERT_KEYS: &[&str] = &["comp", "cutoff", "drive"];
const SUPPORTED_COMP_KEYS: &[&str] = &["threshDb", "ratio"];

#[derive(Clone, Debug)]
struct ChannelExt {
    bus: u32,
    attack: f32,
    decay: f32,
    sustain: f32,
    release: f32,
    delay: f32,
    delay_feedback: f32,
    delay_mix: f32,
}

#[derive(Clone, Debug)]
struct RawBus {
    id: String,
    parent_id: Option<String>,
    gain: f32,
    pan: f32,
    flags: u32,
    comp_thresh_db: f32,
    comp_ratio: f32,
    lowpass_hz: f32,
    drive: f32,
}

#[derive(Clone, Debug)]
struct Bus {
    parent: u32,
    flags: u32,
    gain: f32,
    pan: f32,
    comp_thresh_db: f32,
    comp_ratio: f32,
    lowpass_hz: f32,
    drive: f32,
}

fn db(v: f64) -> f64 {
    10f64.powf(v / 20.0)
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

fn rd_u16(b: &[u8], o: usize) -> u16 {
    u16::from_le_bytes(b[o..o + 2].try_into().unwrap())
}

fn rd_u32(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes(b[o..o + 4].try_into().unwrap())
}

fn opt_f64_range(
    v: Option<&Value>,
    def: f64,
    lo: f64,
    hi: f64,
    label: &str,
) -> Result<f32, String> {
    match v {
        None | Some(Value::Null) => Ok(def as f32),
        Some(val) => {
            let x = val
                .as_f64()
                .filter(|x| x.is_finite())
                .ok_or_else(|| format!("{label} must be a finite number"))?;
            if !(lo..=hi).contains(&x) {
                return Err(format!("{label} must be in {lo}..={hi}"));
            }
            Ok(x as f32)
        }
    }
}

fn opt_cutoff(v: Option<&Value>, label: &str) -> Result<f32, String> {
    match v {
        None | Some(Value::Null) => Ok(0.0),
        Some(val) => {
            let x = val
                .as_f64()
                .filter(|x| x.is_finite())
                .ok_or_else(|| format!("{label} must be a finite number"))?;
            if x == 0.0 {
                Ok(0.0)
            } else if (20.0..=20_000.0).contains(&x) {
                Ok(x as f32)
            } else {
                Err(format!("{label} must be 0 or 20..=20000 Hz"))
            }
        }
    }
}

fn opt_bus_ref<'a>(obj: &'a Map<String, Value>, label: &str) -> Result<Option<&'a str>, String> {
    match obj.get("bus") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) if s.is_empty() => Ok(None),
        Some(Value::String(s)) => Ok(Some(s.as_str())),
        Some(_) => Err(format!("{label} must be a string or null")),
    }
}

fn is_set(m: &Map<String, Value>, key: &str) -> bool {
    matches!(m.get(key), Some(v) if !v.is_null())
}

fn validate_v1_header(bytes: &[u8]) -> Result<(usize, usize), String> {
    if bytes.len() < 32 {
        return Err("HMP2 buffer too short".into());
    }
    if &bytes[..4] != b"HMP2" {
        return Err("invalid HMP2 magic".into());
    }
    let version = rd_u16(bytes, 4);
    if version != 1 {
        return Err(format!("expected HMP2 version 1 buffer, got {version}"));
    }
    let declared_len = rd_u32(bytes, 8) as usize;
    if declared_len != bytes.len() {
        return Err("HMP2 header byte length mismatch".into());
    }
    let ch_count = rd_u16(bytes, 20) as usize;
    let ev_count = rd_u32(bytes, 24) as usize;
    let auto_count = rd_u32(bytes, 28) as usize;
    let expected = 32usize
        .checked_add(
            ch_count
                .checked_mul(64)
                .ok_or("HMP2 channel size overflow")?,
        )
        .and_then(|x| x.checked_add(64))
        .and_then(|x| x.checked_add(ev_count.checked_mul(32)?))
        .and_then(|x| x.checked_add(auto_count.checked_mul(16)?))
        .ok_or("HMP2 size overflow")?;
    if expected != bytes.len() {
        return Err("HMP2 v1 section layout length mismatch".into());
    }
    Ok((ch_count, 32 + ch_count * 64))
}

fn parse_buses(ir: &Value) -> Result<(Vec<Bus>, BTreeMap<String, u32>), String> {
    let mixer = match ir.get("mixer") {
        None | Some(Value::Null) => return Ok((Vec::new(), BTreeMap::new())),
        Some(Value::Object(m)) => m,
        Some(_) => return Err("mixer must be an object or null".into()),
    };
    let arr = match mixer.get("buses") {
        None | Some(Value::Null) => return Ok((Vec::new(), BTreeMap::new())),
        Some(Value::Array(a)) => a,
        Some(_) => return Err("mixer.buses must be an array or null".into()),
    };
    if arr.is_empty() {
        return Ok((Vec::new(), BTreeMap::new()));
    }
    if arr.len() > MAX_BUSES {
        return Err("HMP2 supports at most 128 buses".into());
    }

    let mut raw = Vec::<RawBus>::with_capacity(arr.len());
    let mut raw_idx_by_id = BTreeMap::<String, usize>::new();

    for (i, item) in arr.iter().enumerate() {
        let m = item
            .as_object()
            .ok_or_else(|| format!("mixer.buses[{i}] must be an object"))?;
        let id = match m.get("id") {
            Some(Value::String(s)) if !s.is_empty() => s.clone(),
            _ => return Err(format!("mixer.buses[{i}].id must be a non-empty string")),
        };
        if raw_idx_by_id.insert(id.clone(), i).is_some() {
            return Err(format!("duplicate bus id \"{id}\""));
        }
        let parent_id = opt_bus_ref(m, &format!("mixer.buses.{id}.bus"))?.map(str::to_string);

        let gain_db = match m.get("gainDb") {
            None | Some(Value::Null) => 0.0,
            Some(val) => val
                .as_f64()
                .filter(|x| x.is_finite())
                .ok_or_else(|| format!("mixer.buses.{id}.gainDb must be a finite number"))?,
        };
        let gain_lin = db(gain_db);
        if !gain_lin.is_finite() || !(0.0..=4.0).contains(&gain_lin) {
            return Err(format!(
                "mixer.buses.{id}.gainDb converts outside HMP2 0..=4"
            ));
        }

        let pan = opt_f64_range(m.get("pan"), 0.0, -1.0, 1.0, &format!("mixer.buses.{id}.pan"))?;

        match m.get("params") {
            None | Some(Value::Null) | Some(Value::Object(_)) => {}
            Some(_) => return Err(format!("mixer.buses.{id}.params must be an object or null")),
        }

        let mut flags = 0u32;
        let mut comp_thresh_db = 0.0f32;
        let mut comp_ratio = 1.0f32;
        let mut lowpass_hz = 0.0f32;
        let mut drive = 0.0f32;

        let insert = match m.get("insert") {
            None | Some(Value::Null) => None,
            Some(Value::Object(ins)) => Some(ins),
            Some(_) => return Err(format!("mixer.buses.{id}.insert must be an object or null")),
        };

        if let Some(ins) = insert {
            match ins.get("comp") {
                None | Some(Value::Null) => {}
                Some(Value::Object(comp)) => {
                    flags |= 1;
                    comp_thresh_db = opt_f64_range(
                        comp.get("threshDb"),
                        DEFAULT_COMP_THRESH_DB,
                        -60.0,
                        0.0,
                        &format!("mixer.buses.{id}.insert.comp.threshDb"),
                    )?;
                    comp_ratio = opt_f64_range(
                        comp.get("ratio"),
                        DEFAULT_COMP_RATIO,
                        1.0,
                        20.0,
                        &format!("mixer.buses.{id}.insert.comp.ratio"),
                    )?;
                }
                Some(_) => {
                    return Err(format!(
                        "mixer.buses.{id}.insert.comp must be an object or null"
                    ));
                }
            }
            lowpass_hz = opt_cutoff(ins.get("cutoff"), &format!("mixer.buses.{id}.insert.cutoff"))?;
            drive = opt_f64_range(
                ins.get("drive"),
                0.0,
                0.0,
                1.0,
                &format!("mixer.buses.{id}.insert.drive"),
            )?;
        }

        raw.push(RawBus {
            id,
            parent_id,
            gain: gain_lin as f32,
            pan,
            flags,
            comp_thresh_db,
            comp_ratio,
            lowpass_hz,
            drive,
        });
    }

    let n = raw.len();
    let mut parent_orig = Vec::<Option<usize>>::with_capacity(n);
    let mut indegree = vec![0usize; n];
    for b in &raw {
        match b.parent_id.as_deref() {
            None => parent_orig.push(None),
            Some(pid) => {
                let pi = *raw_idx_by_id.get(pid).ok_or_else(|| {
                    format!(
                        "mixer.buses.{} references unknown parent bus \"{pid}\"",
                        b.id
                    )
                })?;
                indegree[pi] += 1;
                parent_orig.push(Some(pi));
            }
        }
    }

    let mut emitted = vec![false; n];
    let mut order = Vec::<usize>::with_capacity(n);
    loop {
        let next = (0..n).find(|&i| !emitted[i] && indegree[i] == 0);
        let Some(i) = next else {
            break;
        };
        emitted[i] = true;
        order.push(i);
        if let Some(pi) = parent_orig[i] {
            indegree[pi] -= 1;
        }
    }
    if order.len() != n {
        return Err("bus routing cycle detected".into());
    }

    let mut orig_to_sorted = vec![0usize; n];
    let mut sorted_idx_by_id = BTreeMap::<String, u32>::new();
    for (sorted_i, &orig_i) in order.iter().enumerate() {
        orig_to_sorted[orig_i] = sorted_i;
        sorted_idx_by_id.insert(raw[orig_i].id.clone(), sorted_i as u32);
    }

    let mut sorted = Vec::<Bus>::with_capacity(n);
    for (sorted_i, &orig_i) in order.iter().enumerate() {
        let b = &raw[orig_i];
        let parent = match parent_orig[orig_i] {
            None => MASTER_INDEX,
            Some(pi) => {
                let psi = orig_to_sorted[pi];
                debug_assert!(psi > sorted_i);
                psi as u32
            }
        };
        sorted.push(Bus {
            parent,
            flags: b.flags,
            gain: b.gain,
            pan: b.pan,
            comp_thresh_db: b.comp_thresh_db,
            comp_ratio: b.comp_ratio,
            lowpass_hz: b.lowpass_hz,
            drive: b.drive,
        });
    }

    Ok((sorted, sorted_idx_by_id))
}

fn parse_delay_cutoff(ir: &Value) -> Result<f32, String> {
    let Some(sends) = ir
        .get("mixer")
        .and_then(|m| m.get("sends"))
        .and_then(Value::as_array)
    else {
        return Ok(0.0);
    };
    for send in sends {
        if send.get("type").and_then(Value::as_str) != Some("delay") {
            continue;
        }
        let sid = send.get("id").and_then(Value::as_str).unwrap_or("delay");
        let params = match send.get("params") {
            None | Some(Value::Null) => None,
            Some(Value::Object(m)) => Some(m),
            Some(_) => return Err(format!("mixer.sends.{sid}.params must be an object or null")),
        };
        let cutoff = params.and_then(|p| p.get("cutoff"));
        return opt_cutoff(cutoff, &format!("mixer.sends.{sid}.params.cutoff"));
    }
    Ok(0.0)
}

fn parse_channels(
    ir: &Value,
    expected_count: usize,
    bus_idx_by_id: &BTreeMap<String, u32>,
) -> Result<(Vec<ChannelExt>, bool), String> {
    let arr = ir
        .get("channels")
        .and_then(Value::as_array)
        .ok_or("channels must be an array")?;
    if arr.len() != expected_count {
        return Err(format!(
            "HMP2 channel count mismatch: header has {expected_count}, IR has {}",
            arr.len()
        ));
    }
    let mut out = Vec::<ChannelExt>::with_capacity(arr.len());
    let mut needs_v2 = false;

    for (i, ch) in arr.iter().enumerate() {
        let m = ch
            .as_object()
            .ok_or_else(|| format!("channels[{i}] must be an object"))?;
        let id = m.get("id").and_then(Value::as_str).unwrap_or("?");
        let bus = match opt_bus_ref(m, &format!("channels.{id}.bus"))? {
            None => MASTER_INDEX,
            Some(bid) => {
                needs_v2 = true;
                *bus_idx_by_id
                    .get(bid)
                    .ok_or_else(|| format!("channels.{id} references unknown bus \"{bid}\""))?
            }
        };

        let params = match m.get("params") {
            None | Some(Value::Null) => None,
            Some(Value::Object(p)) => Some(p),
            Some(_) => return Err(format!("channels.{id}.params must be an object or null")),
        };

        let (attack, decay, sustain, release, delay, delay_feedback, delay_mix) = match params {
            None => (
                -1.0f32,
                -1.0f32,
                -1.0f32,
                -1.0f32,
                0.0f32,
                DEFAULT_DELAY_FEEDBACK,
                DEFAULT_DELAY_MIX,
            ),
            Some(p) => {
                for key in [
                    "attack",
                    "decay",
                    "sustain",
                    "release",
                    "delay",
                    "delayFeedback",
                    "delayMix",
                ] {
                    if is_set(p, key) {
                        needs_v2 = true;
                    }
                }
                (
                    opt_f64_range(
                        p.get("attack"),
                        -1.0,
                        0.0,
                        5.0,
                        &format!("channels.{id}.params.attack"),
                    )?,
                    opt_f64_range(
                        p.get("decay"),
                        -1.0,
                        0.0,
                        5.0,
                        &format!("channels.{id}.params.decay"),
                    )?,
                    opt_f64_range(
                        p.get("sustain"),
                        -1.0,
                        0.0,
                        1.0,
                        &format!("channels.{id}.params.sustain"),
                    )?,
                    opt_f64_range(
                        p.get("release"),
                        -1.0,
                        0.0,
                        5.0,
                        &format!("channels.{id}.params.release"),
                    )?,
                    opt_f64_range(
                        p.get("delay"),
                        0.0,
                        0.0,
                        2.0,
                        &format!("channels.{id}.params.delay"),
                    )?,
                    opt_f64_range(
                        p.get("delayFeedback"),
                        DEFAULT_DELAY_FEEDBACK as f64,
                        0.0,
                        0.9,
                        &format!("channels.{id}.params.delayFeedback"),
                    )?,
                    opt_f64_range(
                        p.get("delayMix"),
                        DEFAULT_DELAY_MIX as f64,
                        0.0,
                        1.0,
                        &format!("channels.{id}.params.delayMix"),
                    )?,
                )
            }
        };

        out.push(ChannelExt {
            bus,
            attack,
            decay,
            sustain,
            release,
            delay,
            delay_feedback,
            delay_mix,
        });
    }

    Ok((out, needs_v2))
}

pub fn extended(ir: &Value) -> bool {
    ir.pointer("/mixer/buses").and_then(Value::as_array).is_some_and(|b| !b.is_empty())
        || parse_delay_cutoff(ir).unwrap_or_default() != 0.0
        || ir["channels"].as_array().is_some_and(|cs| cs.iter().any(|c| {
            c["params"].as_object().is_some_and(|p| ["attack","decay","sustain","release","delay","delayFeedback","delayMix"].iter().any(|k| is_set(p,k)))
        }))
}

pub fn append(ir: &serde_json::Value, bytes: &mut Vec<u8>) -> Result<(), String> {
    let (ch_count, fx_off) = validate_v1_header(bytes)?;
    let (buses, bus_idx_by_id) = parse_buses(ir)?;
    let delay_cutoff = parse_delay_cutoff(ir)?;
    let (channels, ch_needs_v2) = parse_channels(ir, ch_count, &bus_idx_by_id)?;

    if buses.is_empty() && delay_cutoff == 0.0 && !ch_needs_v2 {
        return Ok(());
    }

    let ext_len = channels
        .len()
        .checked_mul(32)
        .and_then(|x| x.checked_add(buses.len().checked_mul(32)?))
        .ok_or("HMP2 v2 extension size overflow")?;
    let new_total = bytes
        .len()
        .checked_add(ext_len)
        .ok_or("HMP2 size overflow")?;
    if new_total > u32::MAX as usize {
        return Err("HMP2 byte limit exceeded".into());
    }

    let mut o = bytes.len();
    bytes.resize(new_total, 0);

    put_u16(bytes, 4, 2);
    put_u32(bytes, 8, new_total as u32);
    put_u16(bytes, 22, buses.len() as u16);
    put_f32(bytes, fx_off + 28, delay_cutoff);

    for ch in &channels {
        put_u32(bytes, o, ch.bus);
        put_f32(bytes, o + 4, ch.attack);
        put_f32(bytes, o + 8, ch.decay);
        put_f32(bytes, o + 12, ch.sustain);
        put_f32(bytes, o + 16, ch.release);
        put_f32(bytes, o + 20, ch.delay);
        put_f32(bytes, o + 24, ch.delay_feedback);
        put_f32(bytes, o + 28, ch.delay_mix);
        o += 32;
    }

    for bus in &buses {
        put_u32(bytes, o, bus.parent);
        put_u32(bytes, o + 4, bus.flags);
        put_f32(bytes, o + 8, bus.gain);
        put_f32(bytes, o + 12, bus.pan);
        put_f32(bytes, o + 16, bus.comp_thresh_db);
        put_f32(bytes, o + 20, bus.comp_ratio);
        put_f32(bytes, o + 24, bus.lowpass_hz);
        put_f32(bytes, o + 28, bus.drive);
        o += 32;
    }

    debug_assert_eq!(o, bytes.len());
    Ok(())
}

pub fn ignored(ir: &serde_json::Value) -> Vec<String> {
    let mut out = Vec::<String>::new();
    if let Some(buses) = ir.pointer("/mixer/buses").and_then(Value::as_array) {
        for bus in buses {
            let id = bus.get("id").and_then(Value::as_str).unwrap_or("?");
            if let Some(ins) = bus.get("insert").and_then(Value::as_object) {
                for (key, val) in ins {
                    if !val.is_null() && !SUPPORTED_INSERT_KEYS.contains(&key.as_str()) {
                        out.push(format!("mixer.buses.{id}.insert.{key}"));
                    }
                }
                if let Some(comp) = ins.get("comp").and_then(Value::as_object) {
                    for (key, val) in comp {
                        if !val.is_null() && !SUPPORTED_COMP_KEYS.contains(&key.as_str()) {
                            out.push(format!("mixer.buses.{id}.insert.comp.{key}"));
                        }
                    }
                }
            }
            if let Some(params) = bus.get("params").and_then(Value::as_object) {
                for (key, val) in params {
                    if !val.is_null() {
                        out.push(format!("mixer.buses.{id}.params.{key}"));
                    }
                }
            }
        }
    }
    out.sort();
    out.dedup();
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn rd_f32(b: &[u8], o: usize) -> f32 {
        f32::from_le_bytes(b[o..o + 4].try_into().unwrap())
    }

    fn make_v1(ch_count: usize, ev_count: usize, auto_count: usize) -> Vec<u8> {
        let total = 32 + ch_count * 64 + 64 + ev_count * 32 + auto_count * 16;
        let mut b = vec![0u8; total];
        b[..4].copy_from_slice(b"HMP2");
        put_u16(&mut b, 4, 1);
        put_u16(&mut b, 6, 1);
        put_u32(&mut b, 8, total as u32);
        put_u32(&mut b, 12, 48_000);
        put_u32(&mut b, 16, 48_000);
        put_u16(&mut b, 20, ch_count as u16);
        put_u16(&mut b, 22, 0);
        put_u32(&mut b, 24, ev_count as u32);
        put_u32(&mut b, 28, auto_count as u32);
        b
    }

    #[test]
    fn leaves_plain_project_as_v1() {
        let ir = json!({
            "mixer": {"buses": [], "sends": [{"id": "echo", "type": "delay", "params": null}]},
            "channels": [{"id": "lead", "params": null}]
        });
        let orig = make_v1(1, 2, 1);
        let mut buf = orig.clone();
        append(&ir, &mut buf).unwrap();
        assert_eq!(buf, orig);
        assert_eq!(rd_u16(&buf, 4), 1);
        assert_eq!(rd_u16(&buf, 22), 0);
        assert!(ignored(&ir).is_empty());
    }

    #[test]
    fn sorts_buses_stably_child_before_parent_and_packs_extensions() {
        let ir = json!({
            "mixer": {
                "sends": [
                    {"id": "verb", "type": "reverb", "params": {"decay": 2.0}},
                    {"id": "echo", "type": "delay", "params": {"cutoff": 3200}},
                    {"id": "echo2", "type": "delay", "params": {"cutoff": 99999}}
                ],
                "buses": [
                    {"id": "mix", "gainDb": -1.0, "pan": 0.25, "params": null},
                    {"id": "drums", "bus": "mix", "gainDb": -3.0, "insert": {"comp": {"threshDb": -12, "ratio": 4}, "cutoff": 6000, "drive": 0.5}},
                    {"id": "kicks", "bus": "drums", "insert": {}},
                    {"id": "perc", "bus": "mix", "gainDb": 0.0}
                ]
            },
            "channels": [
                {"id": "kick", "bus": "kicks", "params": {"attack": 0.01, "decay": 0.2, "sustain": 0.0, "release": 0.3}},
                {"id": "pad", "params": {"delay": 0.4, "delayFeedback": 0.5, "delayMix": 0.2}},
                {"id": "lead", "bus": "drums", "params": {"delay": 0.375}}
            ]
        });
        let mut buf = make_v1(3, 4, 2);
        let v1_len = buf.len();
        append(&ir, &mut buf).unwrap();

        assert_eq!(rd_u16(&buf, 4), 2);
        assert_eq!(rd_u16(&buf, 22), 4);
        assert_eq!(rd_u32(&buf, 8) as usize, buf.len());
        assert_eq!(buf.len(), v1_len + 3 * 32 + 4 * 32);

        let fx_off = 32 + 3 * 64;
        assert!((rd_f32(&buf, fx_off + 28) - 3200.0).abs() < 1e-6);

        let ch0 = v1_len;
        assert_eq!(rd_u32(&buf, ch0), 0);
        assert!((rd_f32(&buf, ch0 + 4) - 0.01).abs() < 1e-6);
        assert!((rd_f32(&buf, ch0 + 8) - 0.2).abs() < 1e-6);
        assert!((rd_f32(&buf, ch0 + 12) - 0.0).abs() < 1e-6);
        assert!((rd_f32(&buf, ch0 + 16) - 0.3).abs() < 1e-6);
        assert!((rd_f32(&buf, ch0 + 20) - 0.0).abs() < 1e-6);
        assert!((rd_f32(&buf, ch0 + 24) - 0.35).abs() < 1e-6);
        assert!((rd_f32(&buf, ch0 + 28) - 0.3).abs() < 1e-6);

        let ch1 = v1_len + 32;
        assert_eq!(rd_u32(&buf, ch1), u32::MAX);
        assert!((rd_f32(&buf, ch1 + 4) - (-1.0)).abs() < 1e-6);
        assert!((rd_f32(&buf, ch1 + 8) - (-1.0)).abs() < 1e-6);
        assert!((rd_f32(&buf, ch1 + 12) - (-1.0)).abs() < 1e-6);
        assert!((rd_f32(&buf, ch1 + 16) - (-1.0)).abs() < 1e-6);
        assert!((rd_f32(&buf, ch1 + 20) - 0.4).abs() < 1e-6);
        assert!((rd_f32(&buf, ch1 + 24) - 0.5).abs() < 1e-6);
        assert!((rd_f32(&buf, ch1 + 28) - 0.2).abs() < 1e-6);

        let ch2 = v1_len + 64;
        assert_eq!(rd_u32(&buf, ch2), 1);
        assert!((rd_f32(&buf, ch2 + 20) - 0.375).abs() < 1e-6);
        assert!((rd_f32(&buf, ch2 + 24) - 0.35).abs() < 1e-6);
        assert!((rd_f32(&buf, ch2 + 28) - 0.3).abs() < 1e-6);

        let b0 = v1_len + 3 * 32;
        assert_eq!(rd_u32(&buf, b0), 1);
        assert_eq!(rd_u32(&buf, b0 + 4), 0);
        assert!((rd_f32(&buf, b0 + 8) - 1.0).abs() < 1e-6);
        assert!((rd_f32(&buf, b0 + 12) - 0.0).abs() < 1e-6);

        let b1 = b0 + 32;
        assert_eq!(rd_u32(&buf, b1), 3);
        assert_eq!(rd_u32(&buf, b1 + 4), 1);
        assert!((rd_f32(&buf, b1 + 8) - db(-3.0) as f32).abs() < 1e-6);
        assert!((rd_f32(&buf, b1 + 16) - (-12.0)).abs() < 1e-6);
        assert!((rd_f32(&buf, b1 + 20) - 4.0).abs() < 1e-6);
        assert!((rd_f32(&buf, b1 + 24) - 6000.0).abs() < 1e-6);
        assert!((rd_f32(&buf, b1 + 28) - 0.5).abs() < 1e-6);

        let b2 = b0 + 64;
        assert_eq!(rd_u32(&buf, b2), 3);
        assert_eq!(rd_u32(&buf, b2 + 4), 0);
        assert!((rd_f32(&buf, b2 + 8) - 1.0).abs() < 1e-6);

        let b3 = b0 + 96;
        assert_eq!(rd_u32(&buf, b3), u32::MAX);
        assert_eq!(rd_u32(&buf, b3 + 4), 0);
        assert!((rd_f32(&buf, b3 + 8) - db(-1.0) as f32).abs() < 1e-6);
        assert!((rd_f32(&buf, b3 + 12) - 0.25).abs() < 1e-6);
    }

    #[test]
    fn preserves_relative_order_with_delayed_parent() {
        let ir = json!({
            "mixer": {
                "buses": [
                    {"id": "a", "bus": "c"},
                    {"id": "b"},
                    {"id": "c"}
                ]
            },
            "channels": [
                {"id": "x", "bus": "a"},
                {"id": "y", "bus": "b"},
                {"id": "z", "bus": "c"}
            ]
        });
        let mut buf = make_v1(3, 0, 0);
        let v1_len = buf.len();
        append(&ir, &mut buf).unwrap();
        assert_eq!(rd_u32(&buf, v1_len), 0);
        assert_eq!(rd_u32(&buf, v1_len + 32), 1);
        assert_eq!(rd_u32(&buf, v1_len + 64), 2);
        let b_off = v1_len + 3 * 32;
        assert_eq!(rd_u32(&buf, b_off), 2);
        assert_eq!(rd_u32(&buf, b_off + 32), u32::MAX);
        assert_eq!(rd_u32(&buf, b_off + 64), u32::MAX);
    }

    #[test]
    fn upgrades_for_channel_params_or_delay_cutoff_without_buses() {
        let ir_ch = json!({
            "channels": [{"id": "pad", "params": {"attack": 0.0}}]
        });
        let mut b1 = make_v1(1, 0, 0);
        let v1_len = b1.len();
        append(&ir_ch, &mut b1).unwrap();
        assert_eq!(rd_u16(&b1, 4), 2);
        assert_eq!(rd_u16(&b1, 22), 0);
        assert_eq!(b1.len(), v1_len + 32);
        assert!((rd_f32(&b1, v1_len + 4) - 0.0).abs() < 1e-6);
        assert!((rd_f32(&b1, v1_len + 8) - (-1.0)).abs() < 1e-6);

        let ir_fx = json!({
            "mixer": {"sends": [{"id": "echo", "type": "delay", "params": {"cutoff": 2400}}]},
            "channels": [{"id": "pad"}]
        });
        let mut b2 = make_v1(1, 0, 0);
        append(&ir_fx, &mut b2).unwrap();
        assert_eq!(rd_u16(&b2, 4), 2);
        assert_eq!(rd_u16(&b2, 22), 0);
        assert!((rd_f32(&b2, 32 + 64 + 28) - 2400.0).abs() < 1e-6);
    }

    #[test]
    fn rejects_cycles_bad_refs_duplicates_and_bounds() {
        let cases = vec![
            json!({"mixer": {"buses": [{"id": "a", "bus": "a"}]}, "channels": [{"id": "c"}]}),
            json!({"mixer": {"buses": [{"id": "a", "bus": "b"}, {"id": "b", "bus": "a"}]}, "channels": [{"id": "c"}]}),
            json!({"mixer": {"buses": [{"id": "l", "bus": "a"}, {"id": "a", "bus": "b"}, {"id": "b", "bus": "a"}]}, "channels": [{"id": "c"}]}),
            json!({"mixer": {"buses": [{"id": "a", "bus": "missing"}]}, "channels": [{"id": "c"}]}),
            json!({"mixer": {"buses": [{"id": "a"}, {"id": "a"}]}, "channels": [{"id": "c"}]}),
            json!({"mixer": {"buses": []}, "channels": [{"id": "c", "bus": "missing"}]}),
            json!({"channels": [{"id": "c", "params": {"attack": -0.1}}]}),
            json!({"channels": [{"id": "c", "params": {"attack": 5.1}}]}),
            json!({"channels": [{"id": "c", "params": {"sustain": 1.1}}]}),
            json!({"channels": [{"id": "c", "params": {"delay": 2.1}}]}),
            json!({"channels": [{"id": "c", "params": {"delayFeedback": 0.91}}]}),
            json!({"channels": [{"id": "c", "params": {"delayMix": 1.1}}]}),
            json!({"mixer": {"buses": [{"id": "b", "gainDb": 13.0}]}, "channels": [{"id": "c"}]}),
            json!({"mixer": {"buses": [{"id": "b", "pan": -1.1}]}, "channels": [{"id": "c"}]}),
            json!({"mixer": {"buses": [{"id": "b", "insert": {"comp": {"threshDb": -61.0}}}]}, "channels": [{"id": "c"}]}),
            json!({"mixer": {"buses": [{"id": "b", "insert": {"comp": {"threshDb": 0.5}}}]}, "channels": [{"id": "c"}]}),
            json!({"mixer": {"buses": [{"id": "b", "insert": {"comp": {"ratio": 0.9}}}]}, "channels": [{"id": "c"}]}),
            json!({"mixer": {"buses": [{"id": "b", "insert": {"comp": {"ratio": 21.0}}}]}, "channels": [{"id": "c"}]}),
            json!({"mixer": {"buses": [{"id": "b", "insert": {"cutoff": 10.0}}]}, "channels": [{"id": "c"}]}),
            json!({"mixer": {"buses": [{"id": "b", "insert": {"cutoff": 25000.0}}]}, "channels": [{"id": "c"}]}),
            json!({"mixer": {"buses": [{"id": "b", "insert": {"drive": 1.5}}]}, "channels": [{"id": "c"}]}),
            json!({"mixer": {"sends": [{"id": "e", "type": "delay", "params": {"cutoff": 10.0}}]}, "channels": [{"id": "c"}]}),
            json!({"mixer": {"sends": [{"id": "e", "type": "delay", "params": {"cutoff": 25000.0}}]}, "channels": [{"id": "c"}]}),
        ];
        for ir in cases {
            let orig = make_v1(1, 0, 0);
            let mut buf = orig.clone();
            assert!(append(&ir, &mut buf).is_err(), "expected error for {ir}");
            assert_eq!(buf, orig);
        }

        let too_many: Vec<Value> = (0..129).map(|i| json!({"id": format!("b{i}")})).collect();
        let ir = json!({"mixer": {"buses": too_many}, "channels": [{"id": "c"}]});
        let mut buf = make_v1(1, 0, 0);
        assert!(append(&ir, &mut buf).is_err());
    }

    #[test]
    fn rejects_invalid_v1_buffer() {
        let ir = json!({"channels": [{"id": "c", "params": {"attack": 0.1}}]});
        let mut short = vec![0u8; 10];
        assert!(append(&ir, &mut short).is_err());

        let mut v2 = make_v1(1, 0, 0);
        put_u16(&mut v2, 4, 2);
        assert!(append(&ir, &mut v2).is_err());

        let mut mismatch = make_v1(2, 0, 0);
        assert!(append(&ir, &mut mismatch).is_err());
    }

    #[test]
    fn reports_only_unsupported_bus_inserts_and_params() {
        let ir = json!({
            "mixer": {
                "sends": [{"id": "echo", "type": "delay", "params": {"cutoff": 3200, "wow": 0.5}}],
                "buses": [
                    {
                        "id": "drums",
                        "gainDb": -1.5,
                        "pan": 0.0,
                        "mute": true,
                        "insert": {
                            "comp": {"threshDb": -10, "ratio": 3, "attack": 0.01, "knee": null},
                            "cutoff": 8000,
                            "drive": 0.2,
                            "eq": {"low": 2},
                            "limiter": null
                        },
                        "params": {"width": 1.2, "unused": null}
                    },
                    {
                        "id": "vox",
                        "insert": {},
                        "params": null
                    }
                ]
            },
            "channels": [{"id": "lead", "params": {"foo": 1}}]
        });
        assert_eq!(
            ignored(&ir),
            vec![
                "mixer.buses.drums.insert.comp.attack",
                "mixer.buses.drums.insert.eq",
                "mixer.buses.drums.params.width",
            ]
        );
    }
}

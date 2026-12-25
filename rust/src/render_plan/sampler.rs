use super::RenderPlan;
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::path::Path;

mod wav;

const SR: f64 = 48_000.0;
const MAX_ZONES: usize = 32;
const MAX_SRC: usize = 16_000_000;
const MAX_OUT: usize = 16_000_000;
const MAX_WORK: usize = 64_000_000;
const SAMPLER_KEYS: &[&str] = &["zones", "synthMix", "gain", "attack", "release"];
const ZONE_KEYS: &[&str] = &[
    "file", "root", "low", "high", "start", "end", "loop", "reverse",
];

struct Zone {
    file: String,
    sr: u32,
    root: u8,
    low: u8,
    high: u8,
    start: usize,
    end: usize,
    looped: bool,
    rev: bool,
}

struct Sampler {
    zones: Vec<Zone>,
    synth_mix: f64,
    gain: f64,
    attack: f64,
    release: f64,
}

fn check_keys(m: &Map<String, Value>, allowed: &[&str], ctx: &str) -> Result<(), String> {
    for k in m.keys() {
        if !allowed.contains(&k.as_str()) {
            return Err(format!("{ctx}: unknown key '{k}'"));
        }
    }
    Ok(())
}

fn opt_f64(
    m: &Map<String, Value>,
    k: &str,
    def: f64,
    min: f64,
    max: f64,
    ctx: &str,
) -> Result<f64, String> {
    let Some(v) = m.get(k) else { return Ok(def) };
    let x = v
        .as_f64()
        .ok_or_else(|| format!("{ctx}.{k}: expected number"))?;
    if !x.is_finite() || x < min || x > max {
        return Err(format!("{ctx}.{k}: out of range [{min}..{max}]"));
    }
    Ok(x)
}

fn opt_u64(
    m: &Map<String, Value>,
    k: &str,
    def: u64,
    min: u64,
    max: u64,
    ctx: &str,
) -> Result<u64, String> {
    let Some(v) = m.get(k) else { return Ok(def) };
    let x = v
        .as_f64()
        .filter(|x| x.fract() == 0.0 && *x >= 0.0 && *x <= MAX_SRC as f64)
        .ok_or_else(|| format!("{ctx}.{k}: expected integer"))? as u64;
    if x < min || x > max {
        return Err(format!("{ctx}.{k}: out of range [{min}..{max}]"));
    }
    Ok(x)
}

fn opt_bool(m: &Map<String, Value>, k: &str, def: bool, ctx: &str) -> Result<bool, String> {
    let Some(v) = m.get(k) else { return Ok(def) };
    v.as_bool()
        .ok_or_else(|| format!("{ctx}.{k}: expected boolean"))
}

fn parse_sampler(
    val: &Value,
    root: &Path,
    cache: &mut HashMap<String, (u32, Vec<f32>)>,
    total_src: &mut usize,
    ctx: &str,
) -> Result<Sampler, String> {
    let m = val
        .as_object()
        .ok_or_else(|| format!("{ctx}: expected object"))?;
    check_keys(m, SAMPLER_KEYS, ctx)?;
    let zarr = m
        .get("zones")
        .and_then(Value::as_array)
        .ok_or_else(|| format!("{ctx}.zones: expected array"))?;
    if zarr.is_empty() || zarr.len() > MAX_ZONES {
        return Err(format!("{ctx}.zones: count must be 1..={MAX_ZONES}"));
    }
    let synth_mix = opt_f64(m, "synthMix", 0.0, 0.0, 1.0, ctx)?;
    let gain = opt_f64(m, "gain", 1.0, 0.0, 2.0, ctx)?;
    let attack = opt_f64(m, "attack", 0.002, 0.0, 10.0, ctx)?;
    let release = opt_f64(m, "release", 0.012, 0.0, 10.0, ctx)?;
    let mut zones = Vec::with_capacity(zarr.len());
    for (zi, zv) in zarr.iter().enumerate() {
        let zctx = format!("{ctx}.zones[{zi}]");
        let zm = zv
            .as_object()
            .ok_or_else(|| format!("{zctx}: expected object"))?;
        check_keys(zm, ZONE_KEYS, &zctx)?;
        let file = zm
            .get("file")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| format!("{zctx}.file: expected non-empty string"))?
            .to_string();
        let root_key = opt_u64(zm, "root", 60, 0, 127, &zctx)? as u8;
        let low = opt_u64(zm, "low", 0, 0, 127, &zctx)? as u8;
        let high = opt_u64(zm, "high", 127, 0, 127, &zctx)? as u8;
        if low > high {
            return Err(format!("{zctx}: low ({low}) > high ({high})"));
        }
        let start = usize::try_from(opt_u64(zm, "start", 0, 0, u64::MAX, &zctx)?)
            .map_err(|_| format!("{zctx}.start: overflow"))?;
        let looped = opt_bool(zm, "loop", false, &zctx)?;
        let rev = opt_bool(zm, "reverse", false, &zctx)?;
        if !cache.contains_key(&file) {
            let (sr, data) = wav::load(root, &file).map_err(|e| format!("{zctx}.file: {e}"))?;
            if sr == 0 {
                return Err(format!("{zctx}.file: invalid sample rate 0"));
            }
            if data.iter().any(|x| !x.is_finite()) {
                return Err(format!("{zctx}.file: non-finite sample data"));
            }
            *total_src = total_src
                .checked_add(data.len())
                .filter(|&n| n <= MAX_SRC)
                .ok_or_else(|| "sampler source frame limit exceeded".to_string())?;
            cache.insert(file.clone(), (sr, data));
        }
        let &(sr, ref data) = &cache[&file];
        let end = opt_u64(zm, "end", data.len() as u64, 1, data.len() as u64, &zctx)? as usize;
        if start >= end || end > data.len() {
            return Err(format!(
                "{zctx}: invalid slice [{start}..{end}) for len {}",
                data.len()
            ));
        }
        zones.push(Zone {
            file,
            sr,
            root: root_key,
            low,
            high,
            start,
            end,
            looped,
            rev,
        });
    }
    Ok(Sampler {
        zones,
        synth_mix,
        gain,
        attack,
        release,
    })
}

pub(super) fn prepare(
    ir: &Value,
    plan: &mut RenderPlan,
    root: &Path,
) -> Result<Vec<(u16, Vec<f32>)>, String> {
    let Some(chans) = ir.get("channels") else {
        return Ok(Vec::new());
    };
    let chans = chans.as_array().ok_or("ir.channels: expected array")?;
    let frames = plan.frames as usize;
    let mut cache = HashMap::new();
    let mut total_src = 0usize;
    let mut total_out = 0usize;
    let mut work = 0usize;
    let mut mixes = vec![None; plan.channels.len()];
    let mut out = Vec::new();
    for (i, ch) in chans.iter().enumerate() {
        let Some(sval) = ch.get("params").and_then(|p| p.get("sampler")) else {
            continue;
        };
        let ch_id = u16::try_from(i).map_err(|_| format!("channels[{i}]: index overflow"))?;
        if i >= plan.channels.len() {
            return Err(format!("channels[{i}]: missing in render plan"));
        }
        let tune = plan.channels[i].tune as f64;
        if !tune.is_finite() {
            return Err(format!("channels[{i}]: non-finite tune"));
        }
        let s = parse_sampler(
            sval,
            root,
            &mut cache,
            &mut total_src,
            &format!("channels[{i}].params.sampler"),
        )?;
        total_out = total_out
            .checked_add(frames)
            .filter(|&n| n <= MAX_OUT)
            .ok_or_else(|| "sampler output frame limit exceeded".to_string())?;
        let atk_f = (s.attack * SR).round() as usize;
        let rel_f = (s.release * SR).round() as usize;
        let mut buf = vec![0.0f32; frames];
        for ev in plan.events.iter().filter(|e| e.channel == ch_id) {
            let freq = ev.freq as f64;
            if !freq.is_finite() || freq <= 0.0 || !ev.gain.is_finite() {
                return Err(format!("channels[{i}]: invalid event freq/gain"));
            }
            let midi = (69.0 + 12.0 * (freq / 440.0).log2()).round();
            let Some(z) = s
                .zones
                .iter()
                .find(|z| midi >= z.low as f64 && midi <= z.high as f64)
            else {
                continue;
            };
            let start_f = ev.frame as usize;
            if start_f >= frames {
                continue;
            }
            let gate = ev.length as usize;
            let end_t = gate.saturating_add(rel_f).min(frames - start_f);
            let step = (z.sr as f64 / SR)
                * (freq / 440.0)
                * 2f64.powf((69.0 - z.root as f64 + tune) / 12.0);
            if !step.is_finite() || step <= 0.0 {
                return Err(format!("channels[{i}]: invalid resample step"));
            }
            let sl = &cache[&z.file].1[z.start..z.end];
            let len = sl.len();
            let len_f = len as f64;
            let amp = ev.gain as f64 * s.gain;
            let gate_lvl = if atk_f > 0 && gate < atk_f {
                gate as f64 / atk_f as f64
            } else {
                1.0
            };
            let at = |idx: usize| -> f64 { sl[if z.rev { len - 1 - idx } else { idx }] as f64 };
            let mut pos = 0.0f64;
            for t in 0..end_t {
                if !z.looped && pos >= len_f {
                    break;
                }
                work += 1;
                if work > MAX_WORK {
                    return Err("sampler playback work limit exceeded".to_string());
                }
                let p0 = (pos.floor() as usize).min(len - 1);
                let frac = pos - p0 as f64;
                let s0 = at(p0);
                let s1 = if p0 + 1 < len {
                    at(p0 + 1)
                } else if z.looped {
                    at(0)
                } else {
                    0.0
                };
                let env = if t < gate {
                    if atk_f > 0 && t < atk_f {
                        t as f64 / atk_f as f64
                    } else {
                        1.0
                    }
                } else if rel_f > 0 {
                    gate_lvl * (1.0 - (t - gate) as f64 / rel_f as f64).max(0.0)
                } else {
                    0.0
                };
                buf[start_f + t] += ((s0 + (s1 - s0) * frac) * amp * env) as f32;
                pos += step;
                if z.looped && pos >= len_f {
                    pos %= len_f;
                }
            }
        }
        mixes[i] = Some(s.synth_mix);
        out.push((ch_id, buf));
    }
    plan.events
        .retain_mut(|ev| match mixes.get(ev.channel as usize) {
            Some(Some(mix)) if *mix == 0.0 => false,
            Some(Some(mix)) => {
                ev.gain = (ev.gain as f64 * *mix) as f32;
                true
            }
            _ => true,
        });
    Ok(out)
}

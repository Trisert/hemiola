use super::RenderPlan;
use serde_json::{Map, Value};
use std::collections::HashMap;
use std::path::Path;

pub(crate) mod acoustic;
pub(crate) mod reuse;
pub(crate) mod sf2;
mod spectral;
mod phase;
mod wav;
use std::sync::Arc;

const SR: f64 = 48_000.0;
const MAX_ZONES: usize = 96;
const MAX_SRC: usize = 32_000_000;
pub(super) const PAGE: usize = 4096;
use std::sync::atomic::{AtomicUsize, Ordering};
struct Budget(AtomicUsize);
impl Budget {
    fn reserve(&self, n: usize) -> Result<(), String> {
        if self.0.fetch_add(n, Ordering::Relaxed) + n > 64_000_000 {
            Err("sampler output frame limit exceeded".into())
        } else {
            Ok(())
        }
    }
}
pub(super) struct Pages(pub(super) Vec<Option<Arc<[f32]>>>);
impl Pages {
    fn new(frames: usize) -> Self {
        Self(vec![None; frames.div_ceil(PAGE)])
    }
    fn page(&mut self, j: usize, budget: &Budget) -> Result<&mut [f32], String> {
        let slot = &mut self.0[j];
        if slot.is_none() {
            budget.reserve(PAGE)?;
            *slot = Some(vec![0.; PAGE].into());
        }
        Ok(Arc::get_mut(slot.as_mut().unwrap()).expect("unsealed page"))
    }
    fn size(&self) -> usize {
        self.0
            .iter()
            .flatten()
            .map(Arc::as_ptr)
            .collect::<std::collections::HashSet<_>>()
            .len()
            * PAGE
    }
    fn finish(mut self, budget: &Budget) -> Result<Arc<Self>, String> {
        if self
            .0
            .iter()
            .flatten()
            .flat_map(|x| x.iter())
            .any(|x| !(-128.0..=128.0).contains(x))
        {
            return Err("sampler overload".into());
        }
        // Intern identical blocks only after every overlapping voice has been summed.
        // A digest collision cannot change audio; compare floats before sharing.
        let mut unique = HashMap::<blake3::Hash, Arc<[f32]>>::new();
        let mut bytes = [0u8; PAGE * 4];
        for page in self.0.iter_mut().flatten() {
            for (dst, sample) in bytes.chunks_exact_mut(4).zip(page.iter()) {
                dst.copy_from_slice(&sample.to_le_bytes());
            }
            let hash = blake3::hash(&bytes);
            if let Some(old) = unique.get(&hash)
                && old.as_ref() == page.as_ref()
            {
                *page = old.clone();
                budget.0.fetch_sub(PAGE, Ordering::Relaxed);
            } else {
                unique.insert(hash, page.clone());
            }
        }
        Ok(Arc::new(self))
    }
}

const MAX_WORK: usize = 192_000_000;
const SAMPLER_KEYS: &[&str] = &["zones", "synthMix", "gain", "attack", "release"];
const ZONE_KEYS: &[&str] = &[
    "volumeDb",
    "file",
    "root",
    "low",
    "high",
    "start",
    "end",
    "loop",
    "loopStart",
    "pingPong",
    "reverse",
    "minVelocity",
    "maxVelocity",
    "roundRobin",
];

struct Zone {
    level: f64,
    file: String,
    sr: u32,
    root: u8,
    low: u8,
    high: u8,
    start: usize,
    end: usize,
    looped: bool,
    loop_start: usize,
    ping_pong: bool,
    rev: bool,
    min_velocity: f64,
    max_velocity: f64,
    round_robin: u64,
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

fn parse_layer_fields(zm: &Map<String, Value>, ctx: &str) -> Result<(f64, f64, u64), String> {
    let min_velocity = opt_f64(zm, "minVelocity", 0.0, 0.0, 1.0, ctx)?;
    let max_velocity = opt_f64(zm, "maxVelocity", 1.0, 0.0, 1.0, ctx)?;
    if min_velocity > max_velocity {
        return Err(format!(
            "{ctx}: minVelocity ({min_velocity}) > maxVelocity ({max_velocity})"
        ));
    }
    let round_robin = opt_u64(zm, "roundRobin", 0, 0, u64::MAX, ctx)?;
    Ok((min_velocity, max_velocity, round_robin))
}

fn event_velocity(gain: f32) -> f64 {
    (gain as f64).clamp(0.0, 1.0)
}

fn zone_matches(z: &Zone, midi: f64, vel: f64) -> bool {
    midi >= z.low as f64 && midi <= z.high as f64 && vel >= z.min_velocity && vel <= z.max_velocity
}

fn select_zone<'a>(
    zones: &'a [Zone],
    midi: f64,
    vel: f64,
    rr_counts: &mut HashMap<(i32, u64), usize>,
) -> Option<&'a Zone> {
    let first = zones.iter().find(|z| zone_matches(z, midi, vel))?;
    if first.round_robin == 0 {
        return Some(first);
    }
    let group = first.round_robin;
    let count = zones
        .iter()
        .filter(|z| z.round_robin == group && zone_matches(z, midi, vel))
        .count();
    let slot = rr_counts.entry((midi as i32, group)).or_insert(0);
    let pick = *slot % count;
    *slot = slot.wrapping_add(1);
    zones
        .iter()
        .filter(|z| z.round_robin == group && zone_matches(z, midi, vel))
        .nth(pick)
}

fn load_sample(root: &Path, file: &str) -> Result<reuse::Sample, String> {
    let Some(pair) = file.strip_prefix("@bank:") else {
        return wav::load(root, file);
    };
    static BANK: &[u8] = include_bytes!("../../acoustic/voices.pcm");
    let (a, b) = pair.split_once(':').ok_or("invalid bank reference")?;
    let offset = a.parse::<usize>().map_err(|_| "invalid offset")?;
    let frames = b.parse::<usize>().map_err(|_| "invalid frame count")?;
    if offset % 2 != 0 || frames == 0 || frames > 120_000 {
        return Err("invalid sample range".into());
    }
    let end = offset
        .checked_add(frames * 2)
        .ok_or("invalid sample range")?;
    let data = BANK.get(offset..end).ok_or("invalid bank offset")?;
    reuse::sample(data, true, || {
        Ok((
            24000,
            data.chunks_exact(2)
                .map(|p| i16::from_le_bytes([p[0], p[1]]) as f32 / 32768.)
                .collect(),
        ))
    })
}

// The attack plays once. The repeating part is measured in playback order,
// so the same offsets work for a reversed slice.
fn loop_position(pos: f64, start: usize, len: usize, bounce: bool) -> f64 {
    let first = start as f64;
    if bounce && pos > (len - 1) as f64 {
        let span = (len - 1 - start) as f64;
        first + span - ((pos - first) % (2.0 * span) - span).abs()
    } else if pos >= len as f64 {
        first + (pos - first) % (len - start) as f64
    } else {
        pos
    }
}

fn parse_sampler(
    val: &Value,
    root: &Path,
    cache: &mut HashMap<String, reuse::Sample>,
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
        let (min_velocity, max_velocity, round_robin) = parse_layer_fields(zm, &zctx)?;
        if !cache.contains_key(&file) {
            let (sr, data, digest) =
                load_sample(root, &file).map_err(|e| format!("{zctx}.file: {e}"))?;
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
            cache.insert(file.clone(), (sr, data, digest));
        }
        let &(sr, ref data, _) = &cache[&file];
        let end = opt_u64(zm, "end", data.len() as u64, 1, data.len() as u64, &zctx)? as usize;
        if start >= end || end > data.len() {
            return Err(format!(
                "{zctx}: invalid slice [{start}..{end}) for len {}",
                data.len()
            ));
        }
        let loop_start = opt_u64(zm, "loopStart", 0, 0, (end - start - 1) as u64, &zctx)? as usize;
        let ping_pong = opt_bool(zm, "pingPong", false, &zctx)?;
        if !looped && (ping_pong || loop_start != 0) {
            return Err(format!("{zctx}: loopStart and pingPong require loop:true"));
        }
        if ping_pong && end - start - loop_start < 2 {
            return Err(format!("{zctx}: pingPong needs at least two loop frames"));
        }
        zones.push(Zone {
            level: 10f64.powf(opt_f64(zm, "volumeDb", 0., -144., 48., &zctx)? / 20.),
            file,
            sr,
            root: root_key,
            low,
            high,
            start,
            end,
            looped,
            loop_start,
            ping_pong,
            rev,
            min_velocity,
            max_velocity,
            round_robin,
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

fn play(
    plan: &RenderPlan,
    i: usize,
    s: &Sampler,
    sfz: bool,
    cache: &HashMap<String, reuse::Sample>,
    work: &mut usize,
    mut add: impl FnMut(usize, f32) -> Result<(), String>,
) -> Result<(), String> {
    let frames = plan.frames as usize;
    let ch_id = i as u16;
    let tune = plan.channels[i].tune as f64;
    let atk_f = (s.attack * SR).round() as usize;
    let rel_f = (s.release * SR).round() as usize;

    let mut rr_counts = HashMap::new();
    for ev in plan.events.iter().filter(|e| e.channel == ch_id) {
        let freq = ev.freq as f64;
        if !freq.is_finite() || freq <= 0.0 || !ev.gain.is_finite() {
            return Err(format!("channels[{i}]: invalid event freq/gain"));
        }
        let start_f = ev.frame as usize;
        if start_f >= frames {
            continue;
        }
        let midi = (69.0 + 12.0 * (freq / 440.0).log2()).round();
        let vel = event_velocity(ev.gain);
        let vel = if sfz {
            (vel * 127.).round().max(1.) / 127.
        } else {
            vel
        };
        let Some(z) = select_zone(&s.zones, midi, vel, &mut rr_counts) else {
            continue;
        };
        let gate = ev.length as usize;
        let end_t = gate.saturating_add(rel_f).min(frames - start_f);
        let step =
            (z.sr as f64 / SR) * (freq / 440.0) * 2f64.powf((69.0 - z.root as f64 + tune) / 12.0);
        if !step.is_finite() || step <= 0.0 {
            return Err(format!("channels[{i}]: invalid resample step"));
        }
        let sl = &cache[&z.file].1[z.start..z.end];
        let len = sl.len();
        let len_f = len as f64;
        let amp = ev.gain as f64 * s.gain * z.level;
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
            *work += 1;
            if *work > MAX_WORK {
                return Err("sampler playback work limit exceeded".to_string());
            }
            let phase = if z.looped {
                loop_position(pos, z.loop_start, len, z.ping_pong)
            } else {
                pos
            };
            let p0 = (phase.floor() as usize).min(len - 1);
            let frac = phase - p0 as f64;
            let s0 = at(p0);
            let s1 = if p0 + 1 < len {
                at(p0 + 1)
            } else if z.looped {
                at(z.loop_start)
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
            add(start_f + t, ((s0 + (s1 - s0) * frac) * amp * env) as f32)?;
            pos += step;
        }
    }

    Ok(())
}
pub(super) fn prepare(
    ir: &Value,
    plan: &mut RenderPlan,
    root: &Path,
    motions: &[super::expression::Motion],
) -> Result<Vec<(u16, Arc<Pages>)>, String> {
    let Some(chans) = ir.get("channels") else {
        return Ok(Vec::new());
    };
    let chans = chans.as_array().ok_or("ir.channels: expected array")?;
    let frames = plan.frames as usize;
    let mut cache = HashMap::new();
    let mut total_src = 0usize;
    let budget = Budget(AtomicUsize::new(0));
    let mut jobs = Vec::new();
    let mut work = 0usize;
    let mut fonts = sf2::Library::new();
    let mut spectral_frames = 0usize;
    let mut mixes = vec![None; plan.channels.len()];
    let mut out = Vec::new();
    for (i, ch) in chans.iter().enumerate() {
        if ch["params"].get("convolution").is_some() && ch["params"].get("sampler").is_none() {
            return Err("convolution requires a sampled channel".into());
        }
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

        let expanded;
        let sfz = sval.get("sfz").is_some();
        let sval = if sfz {
            expanded = acoustic::expand(root, sval)?;
            &expanded
        } else {
            sval
        };
        let mut assets = Vec::new();
        let spectral = if sval.get("spectral").is_some() {
            spectral_frames += frames;
            if spectral_frames > 64_000_000 {
                return Err("spectral project exceeds 64M frames".into());
            }
            let data = spectral::load(root, sval)?;
            assets.push(blake3::hash(&data));
            Some(data)
        } else {
            None
        };
        let parsed = if spectral.is_some() {
            mixes[i] = Some(0.);
            None
        } else if sval.get("sf2").is_some() {
            assets.push(fonts.fingerprint(root, sval)?);
            mixes[i] = Some(0.0);
            None
        } else {
            let s = parse_sampler(
                sval,
                root,
                &mut cache,
                &mut total_src,
                &format!("channels[{i}].params.sampler"),
            )?;
            assets.extend(s.zones.iter().map(|z| cache[&z.file].2));
            mixes[i] = Some(s.synth_mix);
            Some(s)
        };
        let impulse = ch["params"]
            .get("convolution")
            .map(|v| acoustic::impulse(root, v))
            .transpose()?;
        if let Some(((_, _, hash), _)) = &impulse {
            assets.push(*hash);
        }
        let key = reuse::key(plan, i, &ch["params"], sval, assets.into_iter());
        if let Some((pcm, cost)) = reuse::get(key) {
            budget.reserve(pcm.size())?;
            work += cost;
            out.push((ch_id, pcm));
            continue;
        }
        let motion = motions.iter().find(|m| m.channel == ch_id);
        if motion.is_none()
            && impulse.is_none()
            && let Some(s) = parsed
        {
            jobs.push((i, s, sfz, key));
            continue;
        }
        let before = work;
        let mut buf = if let Some(s) = parsed {
            let mut dense = vec![0.; frames];
            play(plan, i, &s, sfz, &cache, &mut work, |idx, x| {
                dense[idx] += x;
                Ok(())
            })?;
            dense
        } else {
            if let Some(data) = spectral {
                spectral::render(&data, sval, plan, i)?
            } else {
                fonts.render(root, sval, plan, i)?
            }
        };
        if let Some(m) = motion {
            super::vibrato::apply(&mut buf, &m.starts, m.cents, m.hz, m.delay);
        }
        if let Some(((_, ir, _), mix)) = impulse {
            acoustic::wet(&mut buf, &ir, mix)?;
        }
        let mut pages = Pages::new(frames);
        for (j, chunk) in buf.chunks(PAGE).enumerate() {
            if chunk.iter().any(|&v| v != 0.) {
                pages.page(j, &budget)?[..chunk.len()].copy_from_slice(chunk);
            }
        }
        let pcm = pages.finish(&budget)?;
        reuse::put(key, &pcm, work - before);
        out.push((ch_id, pcm));
    }
    if work > MAX_WORK {
        return Err("sampler playback work limit exceeded".into());
    }
    // Only Rust resampling runs concurrently; Blood and LRU stay on their owner thread.
    let workers = std::thread::available_parallelism()
        .map_or(1, usize::from)
        .min(4);
    let run =
        |(i, s, sfz, key): &(usize, Sampler, bool, Option<blake3::Hash>)| -> Result<_, String> {
            let mut pages = Pages::new(frames);
            let mut cost = 0;
            play(plan, *i, s, *sfz, &cache, &mut cost, |idx, x| {
                if x != 0. {
                    pages.page(idx / PAGE, &budget)?[idx % PAGE] += x;
                }
                Ok(())
            })?;
            Ok((*i as u16, pages.finish(&budget)?, cost, *key))
        };
    for batch in jobs.chunks(workers) {
        let results = std::thread::scope(|scope| -> Result<Vec<_>, String> {
            let mut handles = Vec::new();
            for job in &batch[1..] {
                let f = &run;
                handles.push(
                    std::thread::Builder::new()
                        .spawn_scoped(scope, move || f(job))
                        .map_err(|e| e.to_string())?,
                );
            }
            let mut results = vec![run(&batch[0])?];
            for h in handles {
                results.push(h.join().map_err(|_| "sample worker failed")??);
            }
            Ok(results)
        })?;
        for (ch, pcm, cost, key) in results {
            work += cost;
            if work > MAX_WORK {
                return Err("sampler playback work limit exceeded".into());
            }
            reuse::put(key, &pcm, cost);
            out.push((ch, pcm));
        }
    }
    out.sort_by_key(|x| x.0);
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

#[cfg(test)]
mod tests {
    use super::*;

    fn obj(entries: &[(&str, Value)]) -> Map<String, Value> {
        entries
            .iter()
            .map(|(k, v)| ((*k).to_string(), v.clone()))
            .collect()
    }

    fn zone(
        file: &str,
        low: u8,
        high: u8,
        min_velocity: f64,
        max_velocity: f64,
        round_robin: u64,
    ) -> Zone {
        Zone {
            level: 1.,
            file: file.to_string(),
            sr: 48_000,
            root: 60,
            low,
            high,
            start: 0,
            end: 1,
            looped: false,
            loop_start: 0,
            ping_pong: false,
            rev: false,
            min_velocity,
            max_velocity,
            round_robin,
        }
    }

    #[test]
    fn loop_skips_attack_and_bounces_without_repeating_endpoints() {
        let seq = |b| {
            (0..10)
                .map(|p| loop_position(p as f64, 2, 5, b) as usize)
                .collect::<Vec<_>>()
        };
        assert_eq!(seq(false), [0, 1, 2, 3, 4, 2, 3, 4, 2, 3]);
        assert_eq!(seq(true), [0, 1, 2, 3, 4, 3, 2, 3, 4, 3]);
        assert_eq!(loop_position(4.5, 2, 5, true), 3.5);
    }

    #[test]
    fn max_zones_is_96() {
        assert_eq!(MAX_ZONES, 96);
    }

    #[test]
    fn parse_layer_fields_defaults_and_validation() {
        let empty = obj(&[]);
        assert_eq!(parse_layer_fields(&empty, "z").unwrap(), (0.0, 1.0, 0));

        let valid = obj(&[
            ("file", Value::from("a.wav")),
            ("minVelocity", Value::from(0.25)),
            ("maxVelocity", Value::from(0.75)),
            ("roundRobin", Value::from(2)),
        ]);
        check_keys(&valid, ZONE_KEYS, "z").unwrap();
        assert_eq!(parse_layer_fields(&valid, "z").unwrap(), (0.25, 0.75, 2));

        let eq_vel = obj(&[
            ("minVelocity", Value::from(0.5)),
            ("maxVelocity", Value::from(0.5)),
        ]);
        assert_eq!(parse_layer_fields(&eq_vel, "z").unwrap(), (0.5, 0.5, 0));

        let inverted = obj(&[
            ("minVelocity", Value::from(0.8)),
            ("maxVelocity", Value::from(0.2)),
        ]);
        assert!(parse_layer_fields(&inverted, "z").is_err());

        let high_vel = obj(&[("maxVelocity", Value::from(1.1))]);
        assert!(parse_layer_fields(&high_vel, "z").is_err());

        let neg_vel = obj(&[("minVelocity", Value::from(-0.1))]);
        assert!(parse_layer_fields(&neg_vel, "z").is_err());

        let neg_rr = obj(&[("roundRobin", Value::from(-1))]);
        assert!(parse_layer_fields(&neg_rr, "z").is_err());

        let frac_rr = obj(&[("roundRobin", Value::from(1.5))]);
        assert!(parse_layer_fields(&frac_rr, "z").is_err());
    }

    #[test]
    fn velocity_layers_inclusive_and_clamped() {
        let zones = [
            zone("soft", 0, 127, 0.0, 0.5, 0),
            zone("hard", 0, 127, 0.5, 1.0, 0),
        ];
        let mut rr = HashMap::new();
        assert_eq!(
            select_zone(&zones, 60.0, event_velocity(-0.2), &mut rr)
                .unwrap()
                .file,
            "soft"
        );
        assert_eq!(
            select_zone(&zones, 60.0, event_velocity(0.5), &mut rr)
                .unwrap()
                .file,
            "soft"
        );
        assert_eq!(
            select_zone(&zones, 60.0, event_velocity(0.51), &mut rr)
                .unwrap()
                .file,
            "hard"
        );
        assert_eq!(
            select_zone(&zones, 60.0, event_velocity(1.8), &mut rr)
                .unwrap()
                .file,
            "hard"
        );

        let narrow = [zone("mid", 60, 60, 0.4, 0.6, 0)];
        assert!(select_zone(&narrow, 60.0, 0.39, &mut rr).is_none());
        assert_eq!(
            select_zone(&narrow, 60.0, 0.4, &mut rr).unwrap().file,
            "mid"
        );
        assert_eq!(
            select_zone(&narrow, 60.0, 0.6, &mut rr).unwrap().file,
            "mid"
        );
        assert!(select_zone(&narrow, 60.0, 0.61, &mut rr).is_none());
    }

    #[test]
    fn ungrouped_preserves_first_match() {
        let zones = [
            zone("first", 0, 127, 0.0, 1.0, 0),
            zone("second", 0, 127, 0.0, 1.0, 1),
            zone("third", 0, 127, 0.0, 1.0, 1),
        ];
        let mut rr = HashMap::new();
        for _ in 0..4 {
            assert_eq!(
                select_zone(&zones, 60.0, 0.8, &mut rr).unwrap().file,
                "first"
            );
        }
        assert!(rr.is_empty());
    }

    #[test]
    fn round_robin_cycles_per_midi_note_and_group() {
        let zones = [
            zone("a1", 0, 127, 0.0, 1.0, 1),
            zone("b1", 0, 127, 0.0, 1.0, 2),
            zone("a2", 0, 127, 0.0, 1.0, 1),
        ];
        let mut rr = HashMap::new();
        assert_eq!(select_zone(&zones, 60.0, 0.8, &mut rr).unwrap().file, "a1");
        assert_eq!(select_zone(&zones, 62.0, 0.8, &mut rr).unwrap().file, "a1");
        assert_eq!(select_zone(&zones, 60.0, 0.8, &mut rr).unwrap().file, "a2");
        assert_eq!(select_zone(&zones, 60.0, 0.8, &mut rr).unwrap().file, "a1");
        assert_eq!(select_zone(&zones, 62.0, 0.8, &mut rr).unwrap().file, "a2");

        let mut rr_ch2 = HashMap::new();
        assert_eq!(
            select_zone(&zones, 60.0, 0.8, &mut rr_ch2).unwrap().file,
            "a1"
        );

        let vel_groups = [
            zone("s1", 0, 127, 0.0, 0.5, 1),
            zone("s2", 0, 127, 0.0, 0.5, 1),
            zone("h1", 0, 127, 0.5, 1.0, 2),
            zone("h2", 0, 127, 0.5, 1.0, 2),
        ];
        let mut rr_groups = HashMap::new();
        assert_eq!(
            select_zone(&vel_groups, 60.0, 0.3, &mut rr_groups)
                .unwrap()
                .file,
            "s1"
        );
        assert_eq!(
            select_zone(&vel_groups, 60.0, 0.9, &mut rr_groups)
                .unwrap()
                .file,
            "h1"
        );
        assert_eq!(
            select_zone(&vel_groups, 60.0, 0.3, &mut rr_groups)
                .unwrap()
                .file,
            "s2"
        );
        assert_eq!(
            select_zone(&vel_groups, 60.0, 0.9, &mut rr_groups)
                .unwrap()
                .file,
            "h2"
        );
        assert_eq!(
            select_zone(&vel_groups, 60.0, 0.3, &mut rr_groups)
                .unwrap()
                .file,
            "s1"
        );
    }
}

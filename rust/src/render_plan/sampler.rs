use super::RenderPlan;
use rayon::prelude::*;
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
const WORK_CHUNK: usize = 4096;

/// Shared work budget enforcing `MAX_WORK` across sequential and concurrent
/// sampler jobs. Counts only actually executed samples (never speculative
/// reservations), so valid projects with total work `<= limit` can never be
/// falsely rejected while concurrent jobs still abort promptly past `limit`.
struct WorkBudget {
    consumed: AtomicUsize,
    limit: usize,
}

impl WorkBudget {
    fn new(initial: usize) -> Self {
        Self::with_limit(initial, MAX_WORK)
    }

    fn with_limit(initial: usize, limit: usize) -> Self {
        Self {
            consumed: AtomicUsize::new(initial),
            limit,
        }
    }

    fn batch_for(&self, cur: usize) -> usize {
        let avail = self.limit.saturating_sub(cur);
        if avail >= WORK_CHUNK * 32 {
            WORK_CHUNK
        } else if avail >= 256 * 32 {
            256
        } else {
            1
        }
    }

    fn lease(&self) -> WorkLease<'_> {
        let cur = self.consumed.load(Ordering::Relaxed);
        WorkLease {
            budget: self,
            pending: 0,
            batch: self.batch_for(cur),
            used: 0,
        }
    }
}

struct WorkLease<'a> {
    budget: &'a WorkBudget,
    pending: usize,
    batch: usize,
    used: usize,
}

impl WorkLease<'_> {
    #[inline]
    fn tick(&mut self) -> Result<(), String> {
        self.pending += 1;
        self.used += 1;
        if self.pending >= self.batch {
            self.flush()?;
        }
        Ok(())
    }

    #[cold]
    fn flush(&mut self) -> Result<(), String> {
        let n = self.pending;
        if n == 0 {
            return Ok(());
        }
        self.pending = 0;
        let total = self
            .budget
            .consumed
            .fetch_add(n, Ordering::Relaxed)
            .saturating_add(n);
        self.batch = self.budget.batch_for(total);
        if total > self.budget.limit {
            return Err("sampler playback work limit exceeded".into());
        }
        Ok(())
    }

    fn finish(mut self) -> Result<usize, String> {
        self.flush()?;
        Ok(self.used)
    }
}

impl Drop for WorkLease<'_> {
    fn drop(&mut self) {
        if self.pending > 0 {
            self.budget.consumed.fetch_add(self.pending, Ordering::Relaxed);
            self.pending = 0;
        }
    }
}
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

fn zone_matches(z: &Zone, midi: f64, vel: f64, sfz: bool) -> bool {
    if midi < z.low as f64 || midi > z.high as f64 {
        return false;
    }
    if sfz {
        vel >= z.min_velocity && vel <= z.max_velocity
    } else {
        // Event.gain is stored as f32, so match continuous WAV bounds at f32 precision.
        let vel = vel as f32;
        vel >= z.min_velocity as f32 && vel <= z.max_velocity as f32
    }
}

fn select_zone<'a>(
    zones: &'a [Zone],
    midi: f64,
    vel: f64,
    sfz: bool,
    rr_counts: &mut HashMap<(i32, u64), usize>,
) -> Option<&'a Zone> {
    let first = zones.iter().find(|z| zone_matches(z, midi, vel, sfz))?;
    if first.round_robin == 0 {
        return Some(first);
    }
    let group = first.round_robin;
    let count = zones
        .iter()
        .filter(|z| z.round_robin == group && zone_matches(z, midi, vel, sfz))
        .count();
    let slot = rr_counts.entry((midi as i32, group)).or_insert(0);
    let pick = *slot % count;
    *slot = slot.wrapping_add(1);
    zones
        .iter()
        .filter(|z| z.round_robin == group && zone_matches(z, midi, vel, sfz))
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
    work: &mut WorkLease<'_>,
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
        let Some(z) = select_zone(&s.zones, midi, vel, sfz, &mut rr_counts) else {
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
            work.tick()?;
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
fn canon_f64_bits(x: f64) -> [u8; 8] {
    (if x == 0.0 { 0.0 } else { x }).to_le_bytes()
}

struct SpectralSpec {
    is_pcm: bool,
    canonical: [u8; 25],
    canonical_len: usize,
}

impl SpectralSpec {
    fn as_bytes(&self) -> &[u8] {
        &self.canonical[..self.canonical_len]
    }
}

fn validate_spectral_keys(v: &Value) -> Result<(&str, bool), String> {
    let m = v.as_object().ok_or("expected spectral sampler")?;
    let rel = v["spectral"].as_str().ok_or("missing spectral file")?;
    let path = Path::new(rel);
    let is_pcm = path.extension().and_then(|x| x.to_str()) == Some("s16le");
    if is_pcm {
        check_keys(m, &["spectral", "floor", "cutoffHz"], "phase")?;
    } else {
        check_keys(
            m,
            &["spectral", "side", "noise", "width", "tilt"],
            "spectral",
        )?;
        if path.extension().and_then(|x| x.to_str()) != Some("hsp") {
            return Err("expected relative .hsp or .s16le path".into());
        }
    }
    Ok((rel, is_pcm))
}

fn parse_spectral_spec(v: &Value, is_pcm: bool) -> Result<SpectralSpec, String> {
    let m = v.as_object().ok_or("expected spectral sampler")?;
    let mut canonical = [0u8; 25];
    let canonical_len = if is_pcm {
        let floor = opt_f64(m, "floor", 0.2, 0., 10., "phase")?;
        let cutoff = opt_f64(m, "cutoffHz", 11200., 100., 24000., "phase")?;
        canonical[0] = 1;
        canonical[1..9].copy_from_slice(&canon_f64_bits(floor));
        canonical[9..17].copy_from_slice(&canon_f64_bits(cutoff));
        17
    } else {
        let side = match v["side"].as_str() {
            Some("left") => 0u8,
            Some("right") => 1u8,
            _ => return Err("side must be left or right".into()),
        };
        let width = opt_f64(m, "width", 0.65, 0., 1., "spectral")?;
        let noise = opt_f64(m, "noise", 0.6, 0., 2., "spectral")?;
        let tilt = opt_f64(m, "tilt", 0., -3., 3., "spectral")?;
        canonical[0] = side;
        canonical[1..9].copy_from_slice(&canon_f64_bits(width));
        canonical[9..17].copy_from_slice(&canon_f64_bits(noise));
        canonical[17..25].copy_from_slice(&canon_f64_bits(tilt));
        25
    };
    Ok(SpectralSpec {
        is_pcm,
        canonical,
        canonical_len,
    })
}

struct SpectralJob {
    data: Arc<Vec<u8>>,
    hash: blake3::Hash,
    spec: SpectralSpec,
}

fn validate_spectral_trigger(
    plan: &RenderPlan,
    i: usize,
) -> Result<&super::Event, String> {
    let mut events = plan.events.iter().filter(|e| e.channel as usize == i);
    let e = events
        .next()
        .ok_or("spectral sampler needs one C4 trigger")?;
    if events.next().is_some() || (e.freq - 261.62558).abs() > 0.05 || plan.channels[i].tune != 0. {
        return Err("spectral sampler accepts one untuned C4 trigger".into());
    }
    Ok(e)
}

fn render_spectral_segment(
    job: &SpectralJob,
    sval: &Value,
    plan: &RenderPlan,
    i: usize,
) -> Result<(usize, Arc<Vec<f32>>), String> {
    let e = validate_spectral_trigger(plan, i)?;
    let frames = plan.frames as usize;
    let (start, n) = if job.spec.is_pcm {
        let start = (e.frame as usize).min(frames);
        let n = (job.data.len() / 2)
            .min(e.length as usize)
            .min(frames - start);
        (start, n)
    } else {
        let len = u32::from_le_bytes(job.data[8..12].try_into().unwrap()) as usize * 2;
        let start = e.frame as usize;
        if start > frames {
            return Err("spectral trigger beyond project duration".into());
        }
        let end = start.saturating_add(len.min(e.length as usize)).min(frames);
        (start, end - start)
    };
    if n == 0 {
        return Ok((start, Arc::new(Vec::new())));
    }
    let tkey = reuse::spectral_transform_key(job.hash, job.spec.as_bytes(), n, e.gain.to_bits());
    if let Some(seg) = reuse::get_spectral_transform(tkey) {
        return Ok((start, seg));
    }
    let unit_plan = RenderPlan {
        frames: n as u32,
        channels: vec![super::Channel {
            preset: 0,
            flags: 0,
            gain: 1.0,
            pan: 0.0,
            brightness: 0.0,
            space: 0.0,
            punch: 0.0,
            drive: 0.0,
            cutoff: 1.0,
            resonance: 0.0,
            sends: [0.0; 3],
            tune: 0.0,
        }],
        events: vec![super::Event {
            frame: 0,
            length: n as u32,
            freq: e.freq,
            gain: e.gain,
            channel: 0,
            preset: 0,
            seed: 0,
        }],
        autos: Vec::new(),
        fx: [0.0; 16],
        flags: 0,
    };
    let t0 = std::time::Instant::now();
    // Keep ownership of the original allocation even when too large for the LRU.
    let seg = Arc::new(spectral::render(&job.data, sval, &unit_plan, 0)?);
    let elapsed_ns = t0.elapsed().as_nanos() as u64;
    reuse::put_spectral_transform(tkey, seg.clone(), elapsed_ns);
    Ok((start, seg))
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
    let mut spectral_assets: HashMap<String, (Arc<Vec<u8>>, blake3::Hash)> = HashMap::new();
    // Bound per-prepare raw data separately from the transform and plane LRUs.
    // A short project can reference many full-length assets.
    let mut spectral_bytes_left = 64usize << 20;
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
            let (rel, is_pcm) = validate_spectral_keys(sval)?;
            let (data, hash) = if let Some(cached) = spectral_assets.get(rel) {
                reuse::record_spectral_asset_hit();
                cached.clone()
            } else {
                let t0 = std::time::Instant::now();
                let loaded = Arc::new(spectral::load(root, sval)?);
                let hash = blake3::hash(&loaded);
                reuse::record_spectral_load(t0.elapsed().as_nanos() as u64);
                if loaded.capacity() <= spectral_bytes_left {
                    spectral_bytes_left -= loaded.capacity();
                    spectral_assets.insert(rel.to_string(), (loaded.clone(), hash));
                }
                (loaded, hash)
            };
            assets.push(hash);
            validate_spectral_trigger(plan, i)?;
            let spec = parse_spectral_spec(sval, is_pcm)?;
            Some(SpectralJob { data, hash, spec })
        } else {
            None
        };
        let is_spectral = spectral.is_some();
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
        let spectral_spec_bytes = spectral
            .as_ref()
            .map(|job| job.spec.as_bytes());
        let key = reuse::key(
            plan,
            i,
            &ch["params"],
            sval,
            spectral_spec_bytes,
            assets.into_iter(),
        );
        if let Some((pcm, cost)) = reuse::get(key) {
            if is_spectral {
                reuse::record_spectral_plane(true);
            }
            budget.reserve(pcm.size())?;
            work += cost;
            out.push((ch_id, pcm));
            continue;
        }
        if is_spectral {
            reuse::record_spectral_plane(false);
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
        let pcm = if let Some(s) = parsed {
            let mut buf = vec![0.; frames];
            let seq_budget = WorkBudget::new(work);
            let mut lease = seq_budget.lease();
            play(plan, i, &s, sfz, &cache, &mut lease, |idx, x| {
                buf[idx] += x;
                Ok(())
            })?;
            work += lease.finish()?;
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
            pages.finish(&budget)?
        } else if let Some(job) = spectral {
            let (start, seg) = render_spectral_segment(&job, sval, plan, i)?;
            let mut pages = Pages::new(frames);
            if motion.is_none() && impulse.is_none() {
                let mut pos = 0usize;
                while pos < seg.len() {
                    let abs = start + pos;
                    let page_idx = abs / PAGE;
                    let page_off = abs % PAGE;
                    let take = (PAGE - page_off).min(seg.len() - pos);
                    let chunk = &seg[pos..pos + take];
                    if chunk.iter().any(|&v| v != 0.) {
                        pages.page(page_idx, &budget)?[page_off..page_off + take]
                            .copy_from_slice(chunk);
                    }
                    pos += take;
                }
            } else {
                let mut buf = vec![0.; frames];
                buf[start..start + seg.len()].copy_from_slice(&seg);
                if let Some(m) = motion {
                    super::vibrato::apply(&mut buf, &m.starts, m.cents, m.hz, m.delay);
                }
                if let Some(((_, ir, _), mix)) = impulse {
                    acoustic::wet(&mut buf, &ir, mix)?;
                }
                for (j, chunk) in buf.chunks(PAGE).enumerate() {
                    if chunk.iter().any(|&v| v != 0.) {
                        pages.page(j, &budget)?[..chunk.len()].copy_from_slice(chunk);
                    }
                }
            }
            pages.finish(&budget)?
        } else {
            let mut buf = fonts.render(root, sval, plan, i)?;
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
            pages.finish(&budget)?
        };
        reuse::put(key, &pcm, work - before);
        out.push((ch_id, pcm));
    }
    if work > MAX_WORK {
        return Err("sampler playback work limit exceeded".into());
    }
    let work_budget = WorkBudget::new(work);
    // Only Rust resampling runs concurrently; Blood and LRU stay on their owner thread.
    let run =
        |(i, s, sfz, key): &(usize, Sampler, bool, Option<blake3::Hash>)| -> Result<_, String> {
            let mut pages = Pages::new(frames);
            let mut lease = work_budget.lease();
            play(plan, *i, s, *sfz, &cache, &mut lease, |idx, x| {
                if x != 0. {
                    pages.page(idx / PAGE, &budget)?[idx % PAGE] += x;
                }
                Ok(())
            })?;
            let cost = lease.finish()?;
            Ok((*i as u16, pages.finish(&budget)?, cost, *key))
        };
    let results = if jobs.len() <= 1 {
        jobs.iter().map(run).collect::<Result<Vec<_>, String>>()?
    } else if let Some(pool) = crate::engine::worker_pool() {
        pool.install(|| jobs.par_iter().map(run).collect::<Result<Vec<_>, String>>())?
    } else {
        jobs.iter().map(run).collect::<Result<Vec<_>, String>>()?
    };
    for (ch, pcm, cost, key) in results {
        work += cost;
        if work > MAX_WORK {
            return Err("sampler playback work limit exceeded".into());
        }
        reuse::put(key, &pcm, cost);
        out.push((ch, pcm));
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
            select_zone(&zones, 60.0, event_velocity(-0.2), false, &mut rr)
                .unwrap()
                .file,
            "soft"
        );
        assert_eq!(
            select_zone(&zones, 60.0, event_velocity(0.5), false, &mut rr)
                .unwrap()
                .file,
            "soft"
        );
        assert_eq!(
            select_zone(&zones, 60.0, event_velocity(0.51), false, &mut rr)
                .unwrap()
                .file,
            "hard"
        );
        assert_eq!(
            select_zone(&zones, 60.0, event_velocity(1.8), false, &mut rr)
                .unwrap()
                .file,
            "hard"
        );

        let narrow = [zone("mid", 60, 60, 0.4, 0.6, 0)];
        assert!(select_zone(&narrow, 60.0, 0.39, false, &mut rr).is_none());
        assert_eq!(
            select_zone(&narrow, 60.0, 0.4, false, &mut rr)
                .unwrap()
                .file,
            "mid"
        );
        assert_eq!(
            select_zone(&narrow, 60.0, 0.6, false, &mut rr)
                .unwrap()
                .file,
            "mid"
        );
        assert!(select_zone(&narrow, 60.0, 0.61, false, &mut rr).is_none());
    }

    #[test]
    fn velocity_endpoints_align_with_f32_gain_and_preserve_sfz_and_gaps() {
        let prev_f32 = |x: f32| f32::from_bits(x.to_bits() - 1);
        let next_f32 = |x: f32| f32::from_bits(x.to_bits() + 1);
        let quantize_sfz = |g: f32| (event_velocity(g) * 127.0).round().max(1.0) / 127.0;

        let mut rr = HashMap::new();
        for v in 1..=127u8 {
            let exact = v as f64 / 127.0;
            let gain = exact as f32;
            let single = [zone("hit", 60, 60, exact, exact, 0)];
            assert_eq!(
                select_zone(&single, 60.0, quantize_sfz(gain), true, &mut rr)
                    .unwrap()
                    .file,
                "hit"
            );
            assert_eq!(
                select_zone(&single, 60.0, event_velocity(gain), false, &mut rr)
                    .unwrap()
                    .file,
                "hit"
            );
            assert!(
                select_zone(&single, 60.0, event_velocity(prev_f32(gain)), false, &mut rr)
                    .is_none()
            );
            if v < 127 {
                assert!(
                    select_zone(&single, 60.0, event_velocity(next_f32(gain)), false, &mut rr)
                        .is_none()
                );
            }
        }

        // Strict f64 MIDI bounds 63/127 and 64/127 match exact f32-narrowed event gains while
        // keeping adjacent f32 values and the real (63/127, 64/127) gap cleanly separated.
        let v63 = (63.0 / 127.0) as f32;
        let v64 = (64.0 / 127.0) as f32;
        let v_gap = (63.6 / 127.0) as f32;
        let strict_split = [
            zone("soft", 60, 60, 1.0 / 127.0, 63.0 / 127.0, 0),
            zone("hard", 60, 60, 64.0 / 127.0, 1.0, 0),
        ];
        assert_eq!(
            select_zone(&strict_split, 60.0, event_velocity(prev_f32(v63)), false, &mut rr)
                .unwrap()
                .file,
            "soft"
        );
        assert_eq!(
            select_zone(&strict_split, 60.0, event_velocity(v63), false, &mut rr)
                .unwrap()
                .file,
            "soft"
        );
        assert!(
            select_zone(&strict_split, 60.0, event_velocity(next_f32(v63)), false, &mut rr)
                .is_none()
        );
        assert!(
            select_zone(&strict_split, 60.0, event_velocity(v_gap), false, &mut rr).is_none()
        );
        assert!(
            select_zone(&strict_split, 60.0, event_velocity(prev_f32(v64)), false, &mut rr)
                .is_none()
        );
        assert_eq!(
            select_zone(&strict_split, 60.0, event_velocity(v64), false, &mut rr)
                .unwrap()
                .file,
            "hard"
        );
        assert_eq!(
            select_zone(&strict_split, 60.0, event_velocity(next_f32(v64)), false, &mut rr)
                .unwrap()
                .file,
            "hard"
        );
        // SFZ still rounds 63.6/127 -> 64/127 against exact f64 MIDI bounds.
        assert_eq!(
            select_zone(&strict_split, 60.0, quantize_sfz(v_gap), true, &mut rr)
                .unwrap()
                .file,
            "hard"
        );

        // Adjacent f32 zones partition without overlap or false match across one ULP.
        let v63_next = next_f32(v63);
        let adjacent = [
            zone("lo", 60, 60, 0.0, 63.0 / 127.0, 0),
            zone("hi", 60, 60, v63_next as f64, 1.0, 0),
        ];
        assert_eq!(
            select_zone(&adjacent, 60.0, event_velocity(v63), false, &mut rr)
                .unwrap()
                .file,
            "lo"
        );
        assert_eq!(
            select_zone(&adjacent, 60.0, event_velocity(v63_next), false, &mut rr)
                .unwrap()
                .file,
            "hi"
        );
        // A zone strictly at the adjacent f32 value must not match v63.
        let only_prev = [zone("prev", 60, 60, prev_f32(v63) as f64, prev_f32(v63) as f64, 0)];
        let only_next = [zone("next", 60, 60, v63_next as f64, v63_next as f64, 0)];
        assert!(select_zone(&only_prev, 60.0, event_velocity(v63), false, &mut rr).is_none());
        assert!(select_zone(&only_next, 60.0, event_velocity(v63), false, &mut rr).is_none());

        // Round-robin cycles cleanly at exact 63/127 and 64/127 boundaries without advancing on gaps.
        let rr_zones = [
            zone("s1", 60, 60, 1.0 / 127.0, 63.0 / 127.0, 1),
            zone("s2", 60, 60, 1.0 / 127.0, 63.0 / 127.0, 1),
            zone("h1", 60, 60, 64.0 / 127.0, 1.0, 2),
            zone("h2", 60, 60, 64.0 / 127.0, 1.0, 2),
        ];
        let mut rr_state = HashMap::new();
        assert_eq!(
            select_zone(&rr_zones, 60.0, event_velocity(v63), false, &mut rr_state)
                .unwrap()
                .file,
            "s1"
        );
        assert!(
            select_zone(&rr_zones, 60.0, event_velocity(v_gap), false, &mut rr_state).is_none()
        );
        assert_eq!(
            select_zone(&rr_zones, 60.0, event_velocity(v63), false, &mut rr_state)
                .unwrap()
                .file,
            "s2"
        );
        assert_eq!(
            select_zone(&rr_zones, 60.0, event_velocity(v64), false, &mut rr_state)
                .unwrap()
                .file,
            "h1"
        );
        assert_eq!(
            select_zone(&rr_zones, 60.0, quantize_sfz(v_gap), true, &mut rr_state)
                .unwrap()
                .file,
            "h2"
        );
        assert_eq!(
            select_zone(&rr_zones, 60.0, event_velocity(v64), false, &mut rr_state)
                .unwrap()
                .file,
            "h1"
        );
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
                select_zone(&zones, 60.0, 0.8, false, &mut rr).unwrap().file,
                "first"
            );
        }
        assert!(rr.is_empty());
    }

    struct TempDir(std::path::PathBuf);
    impl TempDir {
        fn new(label: &str) -> Self {
            use std::sync::atomic::{AtomicU64, Ordering};
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let nanos = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .expect("clock")
                .as_nanos();
            let seq = NEXT.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "hem_sampler_{label}_{}_{nanos}_{seq}",
                std::process::id()
            ));
            std::fs::create_dir_all(&dir).expect("create temp dir");
            Self(dir)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn make_hsp(freq_hz: f64, amp: f64, hops: usize) -> Vec<u8> {
        let count = hops as u32;
        let len = count * 240;
        let fc = (6000. * (freq_hz / 16.).log2()).round().clamp(0., 57000.) as u16;
        let gc = (240. + 50. * amp.log10()).round().clamp(1., 255.) as u8;
        let mut b = Vec::with_capacity(12 + hops * 14);
        b.extend_from_slice(b"HSP1");
        b.extend_from_slice(&count.to_le_bytes());
        b.extend_from_slice(&len.to_le_bytes());
        for h in 0..hops {
            b.push(1);
            b.extend_from_slice(&[0u8; 8]);
            b.push(if h == 0 { 255 } else { 0 });
            b.extend_from_slice(&fc.to_le_bytes());
            b.push(gc);
            b.push(gc);
        }
        b
    }

    fn make_s16le_tone(frames: usize, freq_hz: f64, amp: f64) -> Vec<u8> {
        let mut out = Vec::with_capacity(frames * 2);
        for i in 0..frames {
            let s = amp * (std::f64::consts::TAU * freq_hz * i as f64 / SR).sin();
            let q = (s * 32767.).round().clamp(-32768., 32767.) as i16;
            out.extend_from_slice(&q.to_le_bytes());
        }
        out
    }

    fn make_plan_for_spectral(frames: u32, starts: &[u32], len: u32, gain: f32) -> RenderPlan {
        RenderPlan {
            frames,
            channels: starts
                .iter()
                .map(|_| super::super::Channel {
                    preset: 0,
                    flags: 0,
                    gain: 1.0,
                    pan: 0.0,
                    brightness: 0.0,
                    space: 0.0,
                    punch: 0.0,
                    drive: 0.0,
                    cutoff: 1.0,
                    resonance: 0.0,
                    sends: [0.0; 3],
                    tune: 0.0,
                })
                .collect(),
            events: starts
                .iter()
                .enumerate()
                .map(|(ch, &frame)| super::super::Event {
                    frame,
                    length: len,
                    freq: 261.62558,
                    gain,
                    channel: ch as u16,
                    preset: 0,
                    seed: 0,
                })
                .collect(),
            autos: Vec::new(),
            fx: [0.0; 16],
            flags: 0,
        }
    }

    fn flatten_pages(pages: &Pages, frames: usize) -> Vec<f32> {
        let mut out = vec![0f32; frames];
        for (j, block) in pages.0.iter().enumerate() {
            if let Some(data) = block {
                let start = j * PAGE;
                if start >= frames {
                    break;
                }
                let n = PAGE.min(frames - start);
                out[start..start + n].copy_from_slice(&data[..n]);
            }
        }
        out
    }

    #[test]
    fn spectral_prep_dedups_reuses_and_invalidates_same_path() {
        reuse::clear();
        reuse::begin();
        let tmp = TempDir::new("spectral_reuse");
        let hsp_path = tmp.0.join("pair.hsp");
        std::fs::write(&hsp_path, make_hsp(440.0, 0.5, 16)).unwrap();

        let ir_pair = serde_json::json!({
            "channels": [
                {"params": {"sampler": {"spectral": "pair.hsp", "side": "left", "noise": 0.0}}},
                {"params": {"sampler": {"spectral": "pair.hsp", "side": "right", "noise": 0.0}}}
            ]
        });
        let frames = 16 * 480u32;
        let mut plan = make_plan_for_spectral(frames, &[0, 0], frames, 1.0);
        let cold = prepare(&ir_pair, &mut plan, &tmp.0, &[]).unwrap();
        let st_cold = reuse::stats().unwrap();
        assert_eq!(st_cold["spectral"]["loads"], 1);
        assert_eq!(st_cold["spectral"]["assetHits"], 1);
        assert_eq!(st_cold["spectral"]["reused"], 0);
        assert_eq!(st_cold["spectral"]["built"], 2);
        assert_eq!(st_cold["spectral"]["transforms"], 2);
        assert_eq!(st_cold["spectral"]["transformHits"], 0);
        let cold_l = flatten_pages(&cold[0].1, frames as usize);
        let cold_r = flatten_pages(&cold[1].1, frames as usize);
        assert!(cold_l.iter().any(|&x| x != 0.0));

        // Warm prepare reuses both planes with zero spectral transforms.
        reuse::begin();
        let mut plan_warm = make_plan_for_spectral(frames, &[0, 0], frames, 1.0);
        let warm = prepare(&ir_pair, &mut plan_warm, &tmp.0, &[]).unwrap();
        let st_warm = reuse::stats().unwrap();
        assert_eq!(st_warm["spectral"]["loads"], 1);
        assert_eq!(st_warm["spectral"]["assetHits"], 1);
        assert_eq!(st_warm["spectral"]["reused"], 2);
        assert_eq!(st_warm["spectral"]["built"], 0);
        assert_eq!(st_warm["spectral"]["transforms"], 0);
        assert_eq!(st_warm["spectral"]["transformHits"], 0);
        assert_eq!(flatten_pages(&warm[0].1, frames as usize), cold_l);
        assert_eq!(flatten_pages(&warm[1].1, frames as usize), cold_r);

        // Explicit defaults canonicalize to the same plane cache key as implicit defaults.
        reuse::begin();
        let ir_defaults = serde_json::json!({
            "channels": [
                {"params": {"sampler": {"spectral": "pair.hsp", "side": "left", "noise": 0.0, "width": 0.65, "tilt": 0.0}}},
                {"params": {"sampler": {"spectral": "pair.hsp", "side": "right", "noise": 0.0, "width": 0.65, "tilt": 0.0}}}
            ]
        });
        let mut plan_def = make_plan_for_spectral(frames, &[0, 0], frames, 1.0);
        let def_out = prepare(&ir_defaults, &mut plan_def, &tmp.0, &[]).unwrap();
        let st_def = reuse::stats().unwrap();
        assert_eq!(st_def["spectral"]["reused"], 2);
        assert_eq!(st_def["spectral"]["transforms"], 0);
        assert_eq!(flatten_pages(&def_out[0].1, frames as usize), cold_l);

        // Plane miss from timeline shift + longer project still hits the transform cache bit-exactly.
        reuse::begin();
        let shifted = 123u32;
        let longer = frames + 600;
        let mut plan_shift = make_plan_for_spectral(longer, &[shifted, shifted], frames, 1.0);
        let shift_out = prepare(&ir_pair, &mut plan_shift, &tmp.0, &[]).unwrap();
        let st_shift = reuse::stats().unwrap();
        assert_eq!(st_shift["spectral"]["reused"], 0);
        assert_eq!(st_shift["spectral"]["built"], 2);
        assert_eq!(st_shift["spectral"]["transforms"], 0);
        assert_eq!(st_shift["spectral"]["transformHits"], 2);
        let shift_l = flatten_pages(&shift_out[0].1, longer as usize);
        assert!(shift_l[..shifted as usize].iter().all(|&x| x == 0.0));
        assert_eq!(
            &shift_l[shifted as usize..shifted as usize + frames as usize],
            cold_l.as_slice()
        );
        assert!(shift_l[shifted as usize + frames as usize..].iter().all(|&x| x == 0.0));

        // Same-path overwrite of identical byte length invalidates both caches immediately.
        let replaced_bytes = make_hsp(880.0, 0.5, 16);
        assert_eq!(replaced_bytes.len(), std::fs::metadata(&hsp_path).unwrap().len() as usize);
        std::fs::write(&hsp_path, replaced_bytes).unwrap();
        reuse::begin();
        let mut plan_inv = make_plan_for_spectral(frames, &[0, 0], frames, 1.0);
        let inv = prepare(&ir_pair, &mut plan_inv, &tmp.0, &[]).unwrap();
        let st_inv = reuse::stats().unwrap();
        assert_eq!(st_inv["spectral"]["reused"], 0);
        assert_eq!(st_inv["spectral"]["built"], 2);
        assert_eq!(st_inv["spectral"]["transforms"], 2);
        assert_eq!(st_inv["spectral"]["transformHits"], 0);
        let inv_l = flatten_pages(&inv[0].1, frames as usize);
        assert_ne!(inv_l, cold_l);

        // Strict validation still rejects bad keys on a second channel sharing the same path.
        let ir_bad_key = serde_json::json!({
            "channels": [
                {"params": {"sampler": {"spectral": "pair.hsp", "side": "left", "noise": 0.0}}},
                {"params": {"sampler": {"spectral": "pair.hsp", "side": "left", "unknown": 1}}}
            ]
        });
        let mut plan_bad = make_plan_for_spectral(frames, &[0, 0], frames, 1.0);
        assert!(prepare(&ir_bad_key, &mut plan_bad, &tmp.0, &[]).is_err());

        // Deleting the file fails even though its previous content is cached.
        std::fs::remove_file(&hsp_path).unwrap();
        let mut plan_gone = make_plan_for_spectral(frames, &[0, 0], frames, 1.0);
        assert!(prepare(&ir_pair, &mut plan_gone, &tmp.0, &[]).is_err());

        reuse::clear();
    }

    #[test]
    fn phase_s16le_reuses_transform_and_invalidates_same_path() {
        reuse::clear();
        reuse::begin();
        let tmp = TempDir::new("phase_reuse");
        let path = tmp.0.join("tone.s16le");
        let frames = 2048usize;
        std::fs::write(&path, make_s16le_tone(frames, 440.0, 0.5)).unwrap();

        let ir_implicit = serde_json::json!({
            "channels": [
                {"params": {"sampler": {"spectral": "tone.s16le"}}}
            ]
        });
        let ir_explicit = serde_json::json!({
            "channels": [
                {"params": {"sampler": {"spectral": "tone.s16le", "floor": 0.2, "cutoffHz": 11200.0}}}
            ]
        });
        let mut p1 = make_plan_for_spectral(frames as u32, &[0], frames as u32, 0.8);
        let cold = flatten_pages(&prepare(&ir_implicit, &mut p1, &tmp.0, &[]).unwrap()[0].1, frames);
        let st1 = reuse::stats().unwrap();
        assert_eq!(st1["spectral"]["loads"], 1);
        assert_eq!(st1["spectral"]["transforms"], 1);

        // Explicit default params hit the plane cache directly.
        reuse::begin();
        let mut p2 = make_plan_for_spectral(frames as u32, &[0], frames as u32, 0.8);
        let warm = flatten_pages(&prepare(&ir_explicit, &mut p2, &tmp.0, &[]).unwrap()[0].1, frames);
        let st2 = reuse::stats().unwrap();
        assert_eq!(st2["spectral"]["reused"], 1);
        assert_eq!(st2["spectral"]["transforms"], 0);
        assert_eq!(warm, cold);

        // Shift trigger offset: plane misses, transform hits bit-exactly.
        reuse::begin();
        let total = (frames + 512) as u32;
        let mut p3 = make_plan_for_spectral(total, &[256], frames as u32, 0.8);
        let shifted = flatten_pages(&prepare(&ir_implicit, &mut p3, &tmp.0, &[]).unwrap()[0].1, total as usize);
        let st3 = reuse::stats().unwrap();
        assert_eq!(st3["spectral"]["built"], 1);
        assert_eq!(st3["spectral"]["transforms"], 0);
        assert_eq!(st3["spectral"]["transformHits"], 1);
        assert_eq!(&shifted[256..256 + frames], cold.as_slice());

        // Same-length overwrite invalidates immediately.
        let replaced = make_s16le_tone(frames, 660.0, 0.5);
        assert_eq!(replaced.len(), frames * 2);
        std::fs::write(&path, replaced).unwrap();
        reuse::begin();
        let mut p4 = make_plan_for_spectral(frames as u32, &[0], frames as u32, 0.8);
        let changed = flatten_pages(&prepare(&ir_implicit, &mut p4, &tmp.0, &[]).unwrap()[0].1, frames);
        let st4 = reuse::stats().unwrap();
        assert_eq!(st4["spectral"]["built"], 1);
        assert_eq!(st4["spectral"]["transforms"], 1);
        assert_eq!(st4["spectral"]["transformHits"], 0);
        assert_ne!(changed, cold);

        // Invalid range still rejected even when asset is loaded/cached.
        let ir_bad = serde_json::json!({
            "channels": [
                {"params": {"sampler": {"spectral": "tone.s16le", "cutoffHz": 99.0}}}
            ]
        });
        let mut p5 = make_plan_for_spectral(frames as u32, &[0], frames as u32, 0.8);
        assert!(prepare(&ir_bad, &mut p5, &tmp.0, &[]).is_err());

        reuse::clear();
    }

    #[test]
    fn round_robin_cycles_per_midi_note_and_group() {
        let zones = [
            zone("a1", 0, 127, 0.0, 1.0, 1),
            zone("b1", 0, 127, 0.0, 1.0, 2),
            zone("a2", 0, 127, 0.0, 1.0, 1),
        ];
        let mut rr = HashMap::new();
        assert_eq!(
            select_zone(&zones, 60.0, 0.8, false, &mut rr).unwrap().file,
            "a1"
        );
        assert_eq!(
            select_zone(&zones, 62.0, 0.8, false, &mut rr).unwrap().file,
            "a1"
        );
        assert_eq!(
            select_zone(&zones, 60.0, 0.8, false, &mut rr).unwrap().file,
            "a2"
        );
        assert_eq!(
            select_zone(&zones, 60.0, 0.8, false, &mut rr).unwrap().file,
            "a1"
        );
        assert_eq!(
            select_zone(&zones, 62.0, 0.8, false, &mut rr).unwrap().file,
            "a2"
        );

        let mut rr_ch2 = HashMap::new();
        assert_eq!(
            select_zone(&zones, 60.0, 0.8, false, &mut rr_ch2)
                .unwrap()
                .file,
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
            select_zone(&vel_groups, 60.0, 0.3, false, &mut rr_groups)
                .unwrap()
                .file,
            "s1"
        );
        assert_eq!(
            select_zone(&vel_groups, 60.0, 0.9, false, &mut rr_groups)
                .unwrap()
                .file,
            "h1"
        );
        assert_eq!(
            select_zone(&vel_groups, 60.0, 0.3, false, &mut rr_groups)
                .unwrap()
                .file,
            "s2"
        );
        assert_eq!(
            select_zone(&vel_groups, 60.0, 0.9, false, &mut rr_groups)
                .unwrap()
                .file,
            "h2"
        );
        assert_eq!(
            select_zone(&vel_groups, 60.0, 0.3, false, &mut rr_groups)
                .unwrap()
                .file,
            "s1"
        );
    }

    #[test]
    fn work_budget_aborts_parallel_jobs_at_limit() {
        let limit = 200_000usize;
        let budget = WorkBudget::with_limit(0, limit);
        let executed = AtomicUsize::new(0);
        let run = |_| -> Result<(), String> {
            let mut lease = budget.lease();
            for _ in 0..50_000 {
                lease.tick()?;
                executed.fetch_add(1, Ordering::Relaxed);
            }
            lease.finish()?;
            Ok(())
        };
        let res = match crate::engine::worker_pool() {
            Some(pool) => pool.install(|| (0..12).into_par_iter().map(run).collect::<Result<Vec<_>, _>>()),
            None => (0..12).map(run).collect::<Result<Vec<_>, _>>(),
        };
        assert!(res.is_err());
        assert!(
            executed.load(Ordering::Relaxed) <= limit + 16 * WORK_CHUNK,
            "parallel jobs exceeded work limit bound: {} > {}",
            executed.load(Ordering::Relaxed),
            limit + 16 * WORK_CHUNK
        );
    }

    #[test]
    fn work_budget_never_falsely_rejects_at_exact_limit() {
        // Discriminating test: live sibling lease near MAX_WORK must not starve
        // another lease of valid remaining budget.
        let budget = WorkBudget::new(MAX_WORK - 32);
        let mut a = budget.lease();
        let mut b = budget.lease();

        a.tick().unwrap();
        for _ in 0..30 {
            b.tick().unwrap();
        }
        assert!(b.tick().is_ok());
        assert_eq!(a.finish().unwrap(), 1);
        assert_eq!(b.finish().unwrap(), 31);
        let mut c = budget.lease();
        assert!(c.tick().is_err());

        // Concurrent exact-limit test across 12 workers repeated 10 times.
        for _ in 0..10 {
            let limit = 240_000usize;
            let par_budget = WorkBudget::with_limit(0, limit);
            let run = |idx: usize| -> Result<usize, String> {
                let mut lease = par_budget.lease();
                let n = if idx == 0 { 1 } else if idx == 1 { 39_999 } else { 20_000 };
                for _ in 0..n {
                    lease.tick()?;
                }
                lease.finish()
            };
            let totals = match crate::engine::worker_pool() {
                Some(pool) => pool
                    .install(|| (0..12).into_par_iter().map(run).collect::<Result<Vec<_>, _>>())
                    .unwrap(),
                None => (0..12).map(run).collect::<Result<Vec<_>, _>>().unwrap(),
            };
            assert_eq!(totals.iter().sum::<usize>(), limit);
        }
    }
}

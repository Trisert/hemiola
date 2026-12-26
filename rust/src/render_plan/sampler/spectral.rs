//! HSP1: tracked sinusoidal partials and eight stochastic envelopes, no waveform data.
use super::*;
use std::{f64::consts::TAU, io::Read, path::Component};
const HOP: usize = 480;
const LIMIT: usize = 24 * 1024 * 1024;
const BANDS: [f64; 9] = [90., 450., 850., 1500., 2400., 3700., 5500., 8000., 11200.];
pub(super) fn load(root: &Path, v: &Value) -> Result<Vec<u8>, String> {
    let m = v.as_object().ok_or("expected spectral sampler")?;
    let path = Path::new(v["spectral"].as_str().ok_or("missing spectral file")?);
    let pcm = path.extension().and_then(|x| x.to_str()) == Some("s16le");
    let limit = if pcm {
        check_keys(m, &["spectral", "floor", "cutoffHz"], "phase")?;
        64_000_000
    } else {
        check_keys(
            m,
            &["spectral", "side", "noise", "width", "tilt"],
            "spectral",
        )?;
        if path.extension().and_then(|x| x.to_str()) != Some("hsp") {
            return Err("expected relative .hsp or .s16le path".into());
        }
        LIMIT
    };
    let mut file = root.canonicalize().map_err(|e| e.to_string())?;
    for c in path.components() {
        let Component::Normal(name) = c else {
            return Err("invalid spectral path".into());
        };
        file.push(name);
        if file.is_symlink() {
            return Err("symlink rejected".into());
        }
    }
    if !file.is_file() {
        return Err("not a spectral file".into());
    }
    let mut b = Vec::new();
    std::fs::File::open(file)
        .and_then(|f| f.take(limit as u64 + 1).read_to_end(&mut b))
        .map_err(|e| e.to_string())?;
    if pcm {
        if b.is_empty() || b.len() > limit || b.len() % 2 != 0 {
            return Err("invalid mono PCM16 length".into());
        }
    } else {
        validate(&b)?;
    }
    Ok(b)
}
fn validate(b: &[u8]) -> Result<usize, String> {
    if !(12..=LIMIT).contains(&b.len()) || &b[..4] != b"HSP1" {
        return Err("bad spectral header".into());
    }
    let count = u32::from_le_bytes(b[4..8].try_into().unwrap()) as usize;
    let len = u32::from_le_bytes(b[8..12].try_into().unwrap()) as usize;
    if count == 0 || count > 90000 || len.div_ceil(240) != count {
        return Err("bad spectral duration".into());
    }
    let mut off = 12;
    let mut prev = 0;
    for _ in 0..count {
        let n = *b.get(off).ok_or("missing spectral row")? as usize;
        off += 9;
        if n > 48 {
            return Err("too many partials".into());
        }
        let mut used = 0u64;
        for p in b
            .get(off..off + n * 5)
            .ok_or("truncated spectral row")?
            .chunks_exact(5)
        {
            if p[0] != 255 {
                if p[0] >= prev || used & (1u64 << p[0]) != 0 {
                    return Err("invalid partial link".into());
                }
                used |= 1u64 << p[0];
            }
            if u16::from_le_bytes([p[1], p[2]]) > 57000 {
                return Err("partial outside frequency limit".into());
            }
        }
        prev = n as u8;
        off += n * 5;
    }
    if off != b.len() {
        return Err("trailing spectral data".into());
    }
    Ok(len * 2)
}
#[derive(Default, Clone, Copy)]
struct Partial {
    freq: f64,
    phase: f64,
    amp: f64,
}
// Rotate a unit vector at the interval's midpoint frequency. Reinitialize every
// hop to bound drift. Unmatched peaks ramp to/from silence rather than click.
fn segment(dst: &mut [f32], a: Partial, b: Partial) -> f64 {
    let step = (a.freq + b.freq) * 0.5 / SR;
    let (sn, cs) = (step * TAU).sin_cos();
    let (mut y, mut x) = (a.phase * TAU).sin_cos();
    let mut amp = a.amp;
    let inc = (b.amp - a.amp) / HOP as f64;
    for v in dst {
        *v += (amp * y) as f32;
        let nx = x * cs - y * sn;
        y = x * sn + y * cs;
        x = nx;
        amp += inc;
    }
    (a.phase + step * HOP as f64).fract()
}
#[derive(Clone, Copy, Default)]
struct Band {
    a: f64,
    b: f64,
    c: f64,
    x: f64,
    x2: f64,
    y: f64,
    y2: f64,
    gain: f64,
}
impl Band {
    fn new(i: usize) -> Self {
        let lo = BANDS[i];
        let hi = BANDS[i + 1];
        let f = (lo * hi).sqrt();
        let w = TAU * f / SR;
        let alpha = w.sin() * (hi - lo) / (2. * f);
        let k = 1. / (1. + alpha);
        Self {
            a: (alpha * k).sqrt(),
            b: 2. * w.cos() * k,
            c: (alpha - 1.) * k,
            ..Default::default()
        }
    }
    fn tick(&mut self, s: f64) -> f64 {
        let out = self.a * (s - self.x2) + self.b * self.y + self.c * self.y2;
        self.x2 = self.x;
        self.x = s;
        self.y2 = self.y;
        self.y = out;
        out
    }
}
fn random(seed: &mut u32) -> f64 {
    let mut x = *seed;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    *seed = x;
    x as f64 / 4294967296. - 0.5
}
pub(super) fn render(
    data: &[u8],
    v: &Value,
    plan: &RenderPlan,
    i: usize,
) -> Result<Vec<f32>, String> {
    let mut events = plan.events.iter().filter(|e| e.channel as usize == i);
    let e = events
        .next()
        .ok_or("spectral sampler needs one C4 trigger")?;
    if events.next().is_some() || (e.freq - 261.62558).abs() > 0.05 || plan.channels[i].tune != 0. {
        return Err("spectral sampler accepts one untuned C4 trigger".into());
    }
    if v["spectral"]
        .as_str()
        .is_some_and(|s| s.ends_with(".s16le"))
    {
        let m = v.as_object().ok_or("phase parameters")?;
        let floor = opt_f64(m, "floor", 0.2, 0., 10., "phase")?;
        let cutoff = opt_f64(m, "cutoffHz", 11200., 100., 24000., "phase")?;
        let mut out = vec![0.; plan.frames as usize];
        let start = (e.frame as usize).min(out.len());
        let n = (data.len() / 2)
            .min(e.length as usize)
            .min(out.len() - start);
        super::phase::render(data, &mut out[start..start + n], e.gain, floor, cutoff);
        return Ok(out);
    }
    let len = validate(data)?;
    let side = match v["side"].as_str() {
        Some("left") => 0,
        Some("right") => 1,
        _ => return Err("side must be left or right".into()),
    };
    let m = v.as_object().ok_or("spectral parameters")?;
    let width = opt_f64(m, "width", 0.65, 0., 1., "spectral")?;
    let noise = opt_f64(m, "noise", 0.6, 0., 2., "spectral")?;
    let tilt = opt_f64(m, "tilt", 0., -3., 3., "spectral")?;
    let mut out = vec![0f32; plan.frames as usize];
    let start = e.frame as usize;
    let end = (start + len.min(e.length as usize)).min(out.len());
    let mut seed = 12478593u32;
    let mut hiss = 31251 + side as u32;
    let mut bands: [Band; 8] = std::array::from_fn(Band::new);
    let gains: [f64; 256] = std::array::from_fn(|j| {
        if j == 0 {
            0.
        } else {
            10f64.powf((j as f64 - 240.) / 50.)
        }
    });
    let mut prev = [Partial::default(); 48];
    let mut last = 0;
    let mut off = 12;
    for dst in out[start..end].chunks_mut(HOP) {
        let n = data[off] as usize;
        let levels = &data[off + 1..off + 9];
        off += 9;
        let mut next = [Partial::default(); 48];
        let mut used = [false; 48];
        for (j, p) in data[off..off + n * 5].chunks_exact(5).enumerate() {
            let f = 16. * 2f64.powf(u16::from_le_bytes([p[1], p[2]]) as f64 / 6000.);
            let level = gains[p[3 + side] as usize];
            let center = (gains[p[3] as usize] + gains[p[4] as usize]) * 0.5;
            let amp = (center + (level - center) * width) * (f / 440.).powf(tilt / 6.0206);
            let a = if p[0] == 255 {
                let phase = random(&mut seed);
                let spread = random(&mut seed) * width * ((f - 100.) / 900.).clamp(0., 1.);
                Partial {
                    freq: f,
                    phase: phase + side as f64 * spread,
                    amp: 0.,
                }
            } else {
                used[p[0] as usize] = true;
                prev[p[0] as usize]
            };
            let mut b = Partial {
                freq: f,
                phase: 0.,
                amp,
            };
            b.phase = segment(dst, a, b);
            next[j] = b;
        }
        for j in 0..last {
            if !used[j] {
                segment(dst, prev[j], Partial { amp: 0., ..prev[j] });
            }
        }
        off += n * 5;
        prev = next;
        last = n;
        if noise > 0. {
            let delta: [f64; 8] = std::array::from_fn(|k| {
                (gains[levels[k] as usize] * noise - bands[k].gain) / HOP as f64
            });
            for sample in dst.iter_mut() {
                let white = random(&mut hiss) * 12f64.sqrt();
                let mut sum = 0.;
                for (k, b) in bands.iter_mut().enumerate() {
                    sum += b.tick(white) * b.gain;
                    b.gain += delta[k];
                }
                *sample += sum as f32;
            }
        }
        for sample in dst.iter_mut() {
            *sample *= e.gain;
        }
    }
    for (k, x) in out[start..end].iter_mut().rev().take(240).enumerate() {
        *x *= k as f32 / 240.;
    }
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validate_links() {
        let mut b = b"HSP1\x01\0\0\0\xf0\0\0\0".to_vec();
        b.extend([1, 0, 0, 0, 0, 0, 0, 0, 0, 255, 1, 1, 1, 1]);
        assert_eq!(validate(&b), Ok(480));
        b[21] = 0;
        assert!(validate(&b).is_err());
        b[21] = 255;
        b.pop();
        assert!(validate(&b).is_err());
    }
    #[test]
    fn oscillator_frequency() {
        let p = Partial {
            amp: 0.5,
            freq: 100.,
            phase: 0.,
        };
        let mut a = [0.; HOP];
        segment(&mut a, p, p);
        assert!((a[120] - 0.5).abs() < 1e-5);
        assert!((a[360] + 0.5).abs() < 1e-5);
    }
}

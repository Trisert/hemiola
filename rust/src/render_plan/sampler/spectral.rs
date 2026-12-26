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

    fn encode_freq(freq: f64) -> u16 {
        (6000. * (freq / 16.).log2()).round().clamp(0., 57000.) as u16
    }

    fn encode_gain(amp: f64) -> u8 {
        if amp <= 0. {
            0
        } else {
            (240. + 50. * amp.log10()).round().clamp(1., 255.) as u8
        }
    }

    fn encode_hsp(rows: &[(u8, u16, u8)]) -> Vec<u8> {
        let count = rows.len() as u32;
        let len = count * (HOP as u32 / 2);
        let mut b = Vec::with_capacity(12 + rows.len() * 14);
        b.extend_from_slice(b"HSP1");
        b.extend_from_slice(&count.to_le_bytes());
        b.extend_from_slice(&len.to_le_bytes());
        for &(link, freq_code, gain_code) in rows {
            b.push(1);
            b.extend_from_slice(&[0u8; 8]);
            b.push(link);
            b.extend_from_slice(&freq_code.to_le_bytes());
            b.push(gain_code);
            b.push(gain_code);
        }
        assert_eq!(validate(&b), Ok(rows.len() * HOP));
        b
    }

    fn unmatched_births_per_hop(b: &[u8]) -> (usize, f64, f64) {
        validate(b).expect("valid HSP1");
        let count = u32::from_le_bytes(b[4..8].try_into().unwrap()) as usize;
        let mut off = 12;
        let mut total = 0usize;
        let mut after_first = 0usize;
        for hop in 0..count {
            let n = b[off] as usize;
            off += 9;
            for p in b[off..off + n * 5].chunks_exact(5) {
                if p[0] == 255 {
                    total += 1;
                    if hop > 0 {
                        after_first += 1;
                    }
                }
            }
            off += n * 5;
        }
        let per_hop = total as f64 / count as f64;
        let subsequent_per_hop = after_first as f64 / count.saturating_sub(1).max(1) as f64;
        (total, per_hop, subsequent_per_hop)
    }

    fn pcm_to_s16le(samples: &[f64]) -> Vec<u8> {
        let mut out = Vec::with_capacity(samples.len() * 2);
        for &s in samples {
            let q = (s * 32767.).round().clamp(-32768., 32767.) as i16;
            out.extend_from_slice(&q.to_le_bytes());
        }
        out
    }

    fn render_channel(data: &[u8], cfg: &Value, frames: usize) -> Vec<f32> {
        let plan = crate::render_plan::RenderPlan {
            frames: frames as u32,
            channels: vec![crate::render_plan::Channel {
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
            events: vec![crate::render_plan::Event {
                frame: 0,
                length: frames as u32,
                freq: 261.62558,
                gain: 1.0,
                channel: 0,
                preset: 0,
                seed: 0,
            }],
            autos: Vec::new(),
            fx: [0.0; 16],
            flags: 0,
        };
        render(data, cfg, &plan, 0).expect("render failed")
    }

    fn aligned_metrics(
        reference: &[f32],
        candidate: &[f32],
        lo: usize,
        hi: usize,
        max_lag: usize,
    ) -> (isize, f64, f64) {
        assert!(lo >= max_lag && hi <= reference.len() && hi + max_lag <= candidate.len());
        let max_lag = max_lag as isize;
        let mut ref_energy = 0.0;
        for &r in &reference[lo..hi] {
            let r = r as f64;
            ref_energy += r * r;
        }
        assert!(ref_energy > 0.0);
        let mut zero_cand_energy = 0.0;
        for &c in &candidate[lo..hi] {
            let c = c as f64;
            zero_cand_energy += c * c;
        }
        let mut best_lag = 0isize;
        let mut best_err = f64::INFINITY;
        for lag in -max_lag..=max_lag {
            let mut cand_energy = 0.0;
            for i in lo..hi {
                let j = (i as isize + lag) as usize;
                let c = candidate[j] as f64;
                cand_energy += c * c;
            }
            if cand_energy == 0.0 {
                continue;
            }
            let scale = (ref_energy / cand_energy).sqrt();
            let mut sse = 0.0;
            for i in lo..hi {
                let j = (i as isize + lag) as usize;
                let d = reference[i] as f64 - scale * candidate[j] as f64;
                sse += d * d;
            }
            let nrmse = (sse / ref_energy).sqrt();
            if nrmse < best_err {
                best_err = nrmse;
                best_lag = lag;
            }
        }
        (best_lag, best_err, (zero_cand_energy / ref_energy).sqrt())
    }

    #[test]
    fn unmatched_births_and_aligned_error_vs_phase_control() {
        const COUNT: usize = 24;
        const FRAMES: usize = COUNT * HOP;
        const MAX_LAG: usize = 240;
        let lo = HOP;
        let hi = FRAMES - HOP;

        let hsp_cfg = serde_json::json!({
            "spectral": "fixture.hsp",
            "side": "left",
            "noise": 0.0,
            "width": 0.65,
            "tilt": 0.0,
        });

        let tone_pcm: Vec<f64> = (0..FRAMES)
            .map(|i| 0.5 * (TAU * 440. * i as f64 / SR).sin())
            .collect();
        let tone_fc = encode_freq(440.);
        let tone_gc = encode_gain(0.5);
        let tone_tracked: Vec<_> = (0..COUNT)
            .map(|h| (if h == 0 { 255 } else { 0 }, tone_fc, tone_gc))
            .collect();
        let tone_reset: Vec<_> = (0..COUNT).map(|_| (255, tone_fc, tone_gc)).collect();

        let kick_freq = |t: f64| 45. + (180. - 45.) * (-t / 0.05).exp();
        let kick_amp = |t: f64| 0.8 * (-t / 0.14).exp();
        let mut phase = 0.;
        let kick_pcm: Vec<f64> = (0..FRAMES)
            .map(|i| {
                let t = i as f64 / SR;
                let s = kick_amp(t) * (TAU * phase).sin();
                phase += kick_freq(t) / SR;
                s
            })
            .collect();
        // HSP1 row h represents the target partial state at the end of hop h.
        let kick_tracked: Vec<_> = (0..COUNT)
            .map(|h| {
                let t_end = ((h + 1) * HOP) as f64 / SR;
                (
                    if h == 0 { 255 } else { 0 },
                    encode_freq(kick_freq(t_end)),
                    encode_gain(kick_amp(t_end)),
                )
            })
            .collect();
        let kick_reset: Vec<_> = (0..COUNT)
            .map(|h| {
                let t_end = ((h + 1) * HOP) as f64 / SR;
                (
                    255,
                    encode_freq(kick_freq(t_end)),
                    encode_gain(kick_amp(t_end)),
                )
            })
            .collect();

        let cases = [
            ("steady_tone", tone_pcm, tone_tracked, tone_reset, 0.05, 10.0),
            ("kick_sweep", kick_pcm, kick_tracked, kick_reset, 0.35, 3.0),
        ];

        for (label, pcm, tracked_rows, reset_rows, tracked_max_err, min_ratio) in cases {
            let pcm_bytes = pcm_to_s16le(&pcm);
            // A cutoff at Nyquist still attenuates high bins. Use unity STFT.
            let mut ctrl = vec![0.0; FRAMES];
            super::super::phase::render(&pcm_bytes, &mut ctrl, 1.0, 0.0, 0.0);
            let mut ctrl_sse = 0.0;
            let mut ctrl_ref_e = 0.0;
            for (i, chunk) in pcm_bytes.chunks_exact(2).enumerate() {
                let s = i16::from_le_bytes([chunk[0], chunk[1]]) as f64 / 32768.;
                let d = ctrl[i] as f64 - s;
                ctrl_sse += d * d;
                ctrl_ref_e += s * s;
            }
            let ctrl_err = (ctrl_sse / ctrl_ref_e).sqrt();
            assert!(ctrl_err < 1e-4, "{label}: phase control error {ctrl_err}");

            let tracked_hsp = encode_hsp(&tracked_rows);
            let reset_hsp = encode_hsp(&reset_rows);
            let (t_births, t_per_hop, t_sub_per_hop) = unmatched_births_per_hop(&tracked_hsp);
            let (r_births, r_per_hop, r_sub_per_hop) = unmatched_births_per_hop(&reset_hsp);
            assert_eq!(t_births, 1, "{label}: tracked birth count");
            assert!((t_per_hop - 1. / COUNT as f64).abs() < 1e-12);
            assert_eq!(t_sub_per_hop, 0.0, "{label}: tracked post-attack births/hop");
            assert_eq!(r_births, COUNT, "{label}: reset birth count");
            assert!((r_per_hop - 1.0).abs() < 1e-12);
            assert!((r_sub_per_hop - 1.0).abs() < 1e-12);

            let tracked_out = render_channel(&tracked_hsp, &hsp_cfg, FRAMES);
            let reset_out = render_channel(&reset_hsp, &hsp_cfg, FRAMES);
            let (t_lag, t_err, t_rms) = aligned_metrics(&ctrl, &tracked_out, lo, hi, MAX_LAG);
            let (r_lag, r_err, r_rms) = aligned_metrics(&ctrl, &reset_out, lo, hi, MAX_LAG);
            eprintln!(
                "{label}: ctrl_err={ctrl_err:.2e} \
                 tracked(births/hop={t_per_hop:.4}, post={t_sub_per_hop:.2}, lag={t_lag}, nrmse={t_err:.4}, rms={t_rms:.4}) \
                 reset(births/hop={r_per_hop:.4}, post={r_sub_per_hop:.2}, lag={r_lag}, nrmse={r_err:.4}, rms={r_rms:.4})"
            );

            assert!(
                t_err < tracked_max_err,
                "{label}: tracked aligned nrmse {t_err} >= {tracked_max_err}"
            );
            assert!(
                (0.85..=1.15).contains(&t_rms),
                "{label}: tracked rms ratio {t_rms} out of [0.85, 1.15]"
            );
            assert!(
                r_err > 0.5 && r_err > t_err * min_ratio,
                "{label}: reset aligned nrmse {r_err} not sufficiently worse than tracked {t_err}"
            );
        }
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
                "hem_spectral_{label}_{}_{nanos}_{seq}",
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

    fn rms(samples: &[f32]) -> f64 {
        let energy: f64 = samples.iter().map(|&s| (s as f64) * (s as f64)).sum();
        (energy / samples.len() as f64).sqrt()
    }

    fn nrmse(reference: &[f32], candidate: &[f32]) -> f64 {
        assert_eq!(reference.len(), candidate.len());
        let mut sse = 0.0;
        let mut ref_e = 0.0;
        for (&r, &c) in reference.iter().zip(candidate) {
            let d = c as f64 - r as f64;
            sse += d * d;
            ref_e += (r as f64) * (r as f64);
        }
        assert!(ref_e > 0.0);
        (sse / ref_e).sqrt()
    }

    #[test]
    fn s16le_load_render_and_validation() {
        const FRAMES: usize = 4800;
        let tmp = TempDir::new("s16le");
        let root = &tmp.0;

        let make_plan = |frames: u32, frame: u32, length: u32, gain: f32| {
            crate::render_plan::RenderPlan {
                frames,
                channels: vec![crate::render_plan::Channel {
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
                events: vec![crate::render_plan::Event {
                    frame,
                    length,
                    freq: 261.62558,
                    gain,
                    channel: 0,
                    preset: 0,
                    seed: 0,
                }],
                autos: Vec::new(),
                fx: [0.0; 16],
                flags: 0,
            }
        };

        let tone_pcm: Vec<f64> = (0..FRAMES)
            .map(|i| 0.5 * (TAU * 440. * i as f64 / SR).sin())
            .collect();
        let tone_bytes = pcm_to_s16le(&tone_pcm);
        std::fs::write(root.join("tone.s16le"), &tone_bytes).unwrap();

        let nyq_pcm: Vec<f64> = (0..FRAMES)
            .map(|i| if i % 2 == 0 { 0.5 } else { -0.5 })
            .collect();
        let nyq_bytes = pcm_to_s16le(&nyq_pcm);
        std::fs::write(root.join("nyq.s16le"), &nyq_bytes).unwrap();

        std::fs::write(root.join("empty.s16le"), []).unwrap();
        std::fs::write(root.join("odd.s16le"), [0u8, 1, 2]).unwrap();
        std::fs::write(root.join(".s16le"), [0u8, 0, 0, 0]).unwrap();

        // load() rejects empty, odd-length, bare ".s16le", unknown keys, and traversal.
        // Note: render() checks ends_with(".s16le") while load() checks Path::extension();
        // load() blocks bare ".s16le" before render().
        assert!(load(root, &serde_json::json!({"spectral": "empty.s16le"})).is_err());
        assert!(load(root, &serde_json::json!({"spectral": "odd.s16le"})).is_err());
        assert!(load(root, &serde_json::json!({"spectral": ".s16le"})).is_err());
        assert!(
            load(
                root,
                &serde_json::json!({"spectral": "tone.s16le", "side": "left"})
            )
            .is_err()
        );
        assert!(load(root, &serde_json::json!({"spectral": "../tone.s16le"})).is_err());

        // Real temp-file load + render on 440 Hz tone matches unity STFT reference.
        let tone_cfg = serde_json::json!({
            "spectral": "tone.s16le",
            "floor": 0.0,
            "cutoffHz": 24000.0,
        });
        let tone_loaded = load(root, &tone_cfg).expect("load tone.s16le");
        assert_eq!(tone_loaded, tone_bytes);
        let tone_out = render_channel(&tone_loaded, &tone_cfg, FRAMES);
        let mut tone_unity = vec![0.0; FRAMES];
        super::super::phase::render(&tone_loaded, &mut tone_unity, 1.0, 0.0, 0.0);
        let tone_err = nrmse(&tone_unity, &tone_out);
        assert!(
            tone_err < 1e-4,
            "440 Hz load+render differed from unity STFT: {tone_err}"
        );

        // Existing production policy: cutoffHz in [100, 24000], floor in [0, 10].
        let full_plan = make_plan(FRAMES as u32, 0, FRAMES as u32, 1.0);
        for bad in [
            serde_json::json!({"spectral": "tone.s16le", "floor": 0.0, "cutoffHz": 0.0}),
            serde_json::json!({"spectral": "tone.s16le", "floor": 0.0, "cutoffHz": 99.0}),
            serde_json::json!({"spectral": "tone.s16le", "floor": 0.0, "cutoffHz": 24001.0}),
            serde_json::json!({"spectral": "tone.s16le", "floor": -0.1, "cutoffHz": 11200.0}),
            serde_json::json!({"spectral": "tone.s16le", "floor": 10.1, "cutoffHz": 11200.0}),
        ] {
            assert!(
                render(&tone_loaded, &bad, &full_plan, 0).is_err(),
                "expected err for {bad}"
            );
        }

        // Nyquist discrimination via real load + render vs direct unity STFT.
        let nyq_default_cfg = serde_json::json!({"spectral": "nyq.s16le"});
        let nyq_explicit_default_cfg = serde_json::json!({
            "spectral": "nyq.s16le",
            "floor": 0.2,
            "cutoffHz": 11200.0,
        });
        let nyq_max_cfg = serde_json::json!({
            "spectral": "nyq.s16le",
            "floor": 0.0,
            "cutoffHz": 24000.0,
        });
        let nyq_loaded = load(root, &nyq_default_cfg).expect("load nyq.s16le");
        assert_eq!(nyq_loaded, nyq_bytes);

        let nyq_default = render_channel(&nyq_loaded, &nyq_default_cfg, FRAMES);
        let nyq_explicit = render_channel(&nyq_loaded, &nyq_explicit_default_cfg, FRAMES);
        assert_eq!(nyq_default, nyq_explicit);

        let nyq_max = render_channel(&nyq_loaded, &nyq_max_cfg, FRAMES);
        let mut nyq_unity = vec![0.0; FRAMES];
        super::super::phase::render(&nyq_loaded, &mut nyq_unity, 1.0, 0.0, 0.0);

        let lo = 512;
        let hi = FRAMES - 512;
        let unity_rms = rms(&nyq_unity[lo..hi]);
        let max_ratio = rms(&nyq_max[lo..hi]) / unity_rms;
        let default_ratio = rms(&nyq_default[lo..hi]) / unity_rms;
        assert!(
            (0.999..=1.001).contains(&(unity_rms / 0.5)),
            "unity Nyquist rms ratio unexpected: {}",
            unity_rms / 0.5
        );
        assert!(
            (0.68..=0.74).contains(&max_ratio),
            "cutoffHz=24000 Nyquist attenuation unexpected: {max_ratio}"
        );
        assert!(
            default_ratio < 0.02,
            "default cutoffHz=11200 Nyquist attenuation unexpected: {default_ratio}"
        );

        // Event frame offset, length slicing, and linear gain scaling through render().
        let full = render(&tone_loaded, &tone_cfg, &make_plan(1024, 100, 512, 1.0), 0).unwrap();
        let half = render(&tone_loaded, &tone_cfg, &make_plan(1024, 100, 512, 0.5), 0).unwrap();
        assert!(full[..100].iter().all(|&s| s == 0.0));
        assert!(full[612..].iter().all(|&s| s == 0.0));
        assert!(rms(&full[100..612]) > 0.2);
        for (&a, &b) in full.iter().zip(&half) {
            assert!((a * 0.5 - b).abs() < 1e-6);
        }
    }
}

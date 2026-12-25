use std::f64::consts::{PI, TAU};

const SR: f64 = 48_000.0;
const MIN_HZ: f64 = 2.0;
const MAX_HZ: f64 = 9.0;
const MAX_CENTS: f64 = 60.0;
const MAX_DELAY_MS: f64 = 1000.0;
const FADE_IN_MS: f64 = 120.0;
const FADE_OUT_MS: f64 = 100.0;

fn raised_cosine_in(pos: usize, len: usize) -> f64 {
    if pos >= len {
        1.0
    } else {
        0.5 - 0.5 * (PI * pos as f64 / len as f64).cos()
    }
}

fn sample_cubic(src: &[f32], pos: f64) -> f32 {
    let last = src.len() - 1;
    let clamped = pos.clamp(0.0, last as f64);
    let i = clamped.floor() as usize;
    let t = clamped - i as f64;
    let y0 = src[i.saturating_sub(1)] as f64;
    let y1 = src[i] as f64;
    let y2 = src[(i + 1).min(last)] as f64;
    let y3 = src[(i + 2).min(last)] as f64;
    let a = -0.5 * y0 + 1.5 * y1 - 1.5 * y2 + 0.5 * y3;
    let b = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
    let c = -0.5 * y0 + 0.5 * y2;
    (((a * t + b) * t + c) * t + y1) as f32
}

pub(super) fn apply(pcm: &mut [f32], onsets: &[usize], cents: f64, hz: f64, delay_ms: f64) {
    let Some(&first) = onsets.first() else {
        return;
    };
    if pcm.len() < 2 || first >= pcm.len() {
        return;
    }
    if !cents.is_finite() || !hz.is_finite() || !delay_ms.is_finite() {
        return;
    }
    let cents = cents.clamp(0.0, MAX_CENTS);
    if cents == 0.0 {
        return;
    }
    let hz = hz.clamp(MIN_HZ, MAX_HZ);
    let delay_ms = delay_ms.clamp(0.0, MAX_DELAY_MS);

    // Zero-mean rate modulation => bounded displacement, zero pitch drift.
    let alpha = (2.0_f64.powf(cents / 1200.0) - 2.0_f64.powf(-cents / 1200.0)) * 0.5;
    let omega = TAU * hz / SR;
    let max_amp = alpha / omega;
    let delay_samples = (delay_ms * 0.001 * SR).round() as usize;
    let fade_in_samples = (FADE_IN_MS * 0.001 * SR).round() as usize;
    let fade_out_samples = (FADE_OUT_MS * 0.001 * SR).round() as usize;

    if first.saturating_add(delay_samples) >= pcm.len() {
        return;
    }

    let pad = max_amp.ceil() as usize + 4;
    let base = first.saturating_sub(pad);
    let src = pcm[base..].to_vec();

    let mut onset_idx = 0usize;
    let mut note_start = first;
    let mut env = 0.0_f64;
    let mut phi = 0.0_f64;
    let mut fade_out_active = false;
    let mut fade_out_start = 0.0_f64;
    let mut fade_out_pos = 0usize;

    for n in first..pcm.len() {
        let mut triggered = false;
        while onset_idx < onsets.len() && onsets[onset_idx] <= n {
            onset_idx += 1;
            triggered = true;
        }
        if triggered {
            note_start = onsets[onset_idx - 1];
            if env > 0.0 {
                fade_out_active = true;
                fade_out_start = env;
                fade_out_pos = 0;
            } else {
                fade_out_active = false;
                phi = 0.0;
            }
        }

        let age = n - note_start;
        let target = if age < delay_samples {
            0.0
        } else {
            raised_cosine_in(age - delay_samples, fade_in_samples)
        };

        if fade_out_active {
            if fade_out_pos >= fade_out_samples {
                fade_out_active = false;
                env = target;
                if target == 0.0 {
                    phi = 0.0;
                }
            } else {
                let u = fade_out_pos as f64 / fade_out_samples as f64;
                let out_env = fade_out_start * 0.5 * (1.0 + (PI * u).cos());
                fade_out_pos += 1;
                if out_env <= target {
                    fade_out_active = false;
                    env = target;
                } else {
                    env = out_env;
                }
            }
        } else {
            env = target;
        }

        if env > 0.0 {
            let delta = env * max_amp * phi.sin();
            let pos = (n as f64 - delta) - base as f64;
            pcm[n] = sample_cubic(&src, pos);
            phi += omega;
            if phi >= TAU {
                phi -= TAU;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sine(len: usize, freq: f64) -> Vec<f32> {
        (0..len)
            .map(|n| (TAU * freq * n as f64 / SR).sin() as f32)
            .collect()
    }

    fn upward_crossings(pcm: &[f32]) -> Vec<f64> {
        let mut out = Vec::new();
        for i in 1..pcm.len() {
            let a = pcm[i - 1] as f64;
            let b = pcm[i] as f64;
            if a <= 0.0 && b > 0.0 {
                out.push((i - 1) as f64 + (-a) / (b - a));
            }
        }
        out
    }

    #[test]
    fn noop_cases_preserve_audio() {
        let orig = sine(4096, 440.0);

        let mut buf = orig.clone();
        apply(&mut buf, &[100], 0.0, 5.0, 0.0);
        assert_eq!(buf, orig);

        let mut buf = orig.clone();
        apply(&mut buf, &[], 30.0, 5.0, 0.0);
        assert_eq!(buf, orig);

        let mut buf = orig.clone();
        apply(&mut buf, &[4096], 30.0, 5.0, 0.0);
        assert_eq!(buf, orig);

        let mut buf = orig.clone();
        apply(&mut buf, &[0], f64::NAN, 5.0, 0.0);
        assert_eq!(buf, orig);

        let mut empty = Vec::new();
        apply(&mut empty, &[0], 30.0, 5.0, 0.0);
        assert!(empty.is_empty());
    }

    #[test]
    fn zero_before_first_onset_and_delay_with_smooth_fade() {
        let orig = sine(24_000, 440.0);
        let mut buf = orig.clone();
        apply(&mut buf, &[4_000], 25.0, 6.0, 100.0);

        assert_eq!(buf.len(), orig.len());
        assert_eq!(&buf[..8_800], &orig[..8_800]);
        assert!(buf.iter().all(|s| s.is_finite()));

        let early_diff = buf[8_800..9_000]
            .iter()
            .zip(&orig[8_800..9_000])
            .map(|(a, b)| (a - b).abs())
            .fold(0.0_f32, f32::max);
        let steady_diff = buf[16_000..24_000]
            .iter()
            .zip(&orig[16_000..24_000])
            .map(|(a, b)| (a - b).abs())
            .fold(0.0_f32, f32::max);
        assert!(early_diff < steady_diff * 0.2);
        assert!(steady_diff > 0.05);
    }

    #[test]
    fn zero_pitch_drift_and_bounded_warp() {
        let mut buf = sine(144_000, 440.0);
        apply(&mut buf, &[0], 40.0, 5.0, 0.0);

        assert_eq!(buf.len(), 144_000);
        assert!(buf.iter().all(|s| s.is_finite() && s.abs() <= 1.01));

        // 2.0 s window = 10 full vibrato cycles at 5 Hz => 880 crossings at 440 Hz.
        let crossings = upward_crossings(&buf[24_000..120_000]);
        assert!((crossings.len() as i64 - 880).abs() <= 1);

        let mut min_period = f64::INFINITY;
        let mut max_period = 0.0_f64;
        for w in crossings.windows(2) {
            let p = w[1] - w[0];
            min_period = min_period.min(p);
            max_period = max_period.max(p);
        }
        assert!(min_period < 107.5);
        assert!(max_period > 110.5);
    }

    #[test]
    fn retrigger_avoids_discontinuity_and_is_deterministic() {
        let orig = sine(48_000, 440.0);
        let onsets = [0, 0, 12_000, 18_000, 26_000, 999_999];
        let mut a = orig.clone();
        let mut b = orig;
        apply(&mut a, &onsets, 60.0, 5.0, 50.0);
        apply(&mut b, &onsets, 60.0, 5.0, 50.0);

        assert_eq!(a, b);
        assert_eq!(a.len(), 48_000);

        let max_step = a
            .windows(2)
            .map(|w| (w[1] - w[0]).abs())
            .fold(0.0_f32, f32::max);
        assert!(max_step < 0.08, "unexpected discontinuity: {max_step}");
    }

    #[test]
    fn clamps_out_of_range_parameters() {
        let orig = sine(24_000, 440.0);
        let mut hi_clamped = orig.clone();
        let mut hi_exact = orig.clone();
        apply(&mut hi_clamped, &[0], 100.0, 20.0, 2000.0);
        apply(&mut hi_exact, &[0], 60.0, 9.0, 1000.0);
        assert_eq!(hi_clamped, hi_exact);
        assert_eq!(hi_clamped, orig);

        let mut lo_clamped = orig.clone();
        let mut lo_exact = orig;
        apply(&mut lo_clamped, &[0], 10.0, 0.5, -50.0);
        apply(&mut lo_exact, &[0], 10.0, 2.0, 0.0);
        assert_eq!(lo_clamped, lo_exact);
    }
}

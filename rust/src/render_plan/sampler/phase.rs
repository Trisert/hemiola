//! Phase-preserving STFT for bounded mono 48 kHz signed PCM16LE assets.
use std::f64::consts::TAU;
const N: usize = 2048;
const STEP: usize = N / 8;
const OVERLAP_SUM: f64 = 3.;

fn twiddles() -> Vec<(f64, f64)> {
    (0..N)
        .map(|i| {
            let (s, c) = (TAU * i as f64 / N as f64).sin_cos();
            (c, s)
        })
        .collect()
}

fn hann(roots: &[(f64, f64)]) -> Vec<f64> {
    roots.iter().map(|(c, _)| 0.5 - 0.5 * c).collect()
}

fn hop_ends(len: usize) -> std::iter::StepBy<std::ops::Range<usize>> {
    (STEP..len + N).step_by(STEP)
}

fn hop_bounds(len: usize, end: usize) -> (usize, usize) {
    (N.saturating_sub(end), N - end.saturating_sub(len))
}
fn fft(a: &mut [(f64, f64)], roots: &[(f64, f64)], inverse: bool) {
    for i in 1..N {
        let j = i.reverse_bits() >> (usize::BITS - N.ilog2());
        if j > i {
            a.swap(i, j)
        }
    }
    let mut half = 1;
    while half < N {
        for block in a.chunks_exact_mut(half * 2) {
            let (l, r) = block.split_at_mut(half);
            for j in 0..half {
                let (c, s) = roots[j * N / (half * 2)];
                let s = if inverse { s } else { -s };
                let (x, y) = r[j];
                let (re, im) = (x * c - y * s, x * s + y * c);
                r[j] = (l[j].0 - re, l[j].1 - im);
                l[j].0 += re;
                l[j].1 += im;
            }
        }
        half *= 2;
    }
}
pub(super) fn render(data: &[u8], out: &mut [f32], gain: f32, floor: f64, cutoff: f64) {
    let roots = twiddles();
    let win = hann(&roots);
    let filter: Vec<_> = (0..N)
        .map(|j| {
            let f = j.min(N - j) as f64 * 48000. / N as f64;
            if cutoff == 0. {
                1.
            } else {
                1. / (1. + (f / cutoff).powi(16)).sqrt()
            }
        })
        .collect();
    let mut a = vec![(0., 0.); N];
    // Pre-roll and post-roll give every output sample eight Hann windows;
    // their squared sum is 3, including at the first and last samples.
    for end in hop_ends(out.len()) {
        let (lo, hi) = hop_bounds(out.len(), end);
        a.fill((0., 0.));
        for j in lo..hi {
            let i = 2 * (end + j - N);
            a[j].0 = win[j] * i16::from_le_bytes([data[i], data[i + 1]]) as f64 / 32768.;
        }
        fft(&mut a, &roots, false);
        for (j, (x, y)) in a.iter_mut().enumerate() {
            let p = *x * *x + *y * *y;
            let g = filter[j] * if floor == 0. { 1. } else { p / (p + floor) };
            *x *= g;
            *y *= g;
        }
        fft(&mut a, &roots, true);
        for j in lo..hi {
            out[end + j - N] += (win[j] * a[j].0 / (OVERLAP_SUM * N as f64)) as f32 * gain;
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    const TOL: f64 = 1e-6;
    const EDGE_LENS: [usize; 12] = [
        0,
        1,
        2,
        STEP - 1,
        STEP,
        STEP + 1,
        N - 1,
        N,
        N + 1,
        2 * N - 1,
        2 * N,
        2 * N + 1,
    ];

    fn to_s16le(samples: &[i16]) -> Vec<u8> {
        samples.iter().flat_map(|s| s.to_le_bytes()).collect()
    }

    fn assert_unity(label: &str, samples: &[i16]) {
        let bytes = to_s16le(samples);
        let mut out = vec![0.0f32; samples.len()];
        render(&bytes, &mut out, 1.0, 0.0, 0.0);
        for (idx, (&src, &dst)) in samples.iter().zip(&out).enumerate() {
            let expected = src as f64 / 32768.0;
            let err = (expected - dst as f64).abs();
            assert!(
                err < TOL,
                "{label} len={} idx={idx}: expected={expected} actual={dst} err={err:.3e}",
                samples.len()
            );
        }
    }

    #[test]
    fn squared_window_sum_at_all_offsets_and_boundaries() {
        let roots = twiddles();
        let win = hann(&roots);
        assert_eq!(win.len(), N);
        assert_eq!(win[0], 0.0);
        assert!((win[N / 2] - 1.0).abs() < 1e-12);
        for j in 1..N {
            assert!((win[j] - win[N - j]).abs() < 1e-12, "symmetry at j={j}");
        }
        for offset in 0..STEP {
            let sum_sq: f64 = (offset..N).step_by(STEP).map(|j| win[j] * win[j]).sum();
            assert!(
                (sum_sq - OVERLAP_SUM).abs() < TOL,
                "offset={offset}: sum_sq={sum_sq}"
            );
        }
        let expected_hits = N / STEP;
        for len in EDGE_LENS.into_iter().chain([8195]) {
            let mut sum_sq = vec![0.0f64; len];
            let mut hits = vec![0usize; len];
            for end in hop_ends(len) {
                let (lo, hi) = hop_bounds(len, end);
                assert!(lo <= hi && hi <= N, "len={len} end={end}: lo={lo} hi={hi}");
                for j in lo..hi {
                    let idx = end + j - N;
                    sum_sq[idx] += win[j] * win[j];
                    hits[idx] += 1;
                }
            }
            for (idx, (&s, &h)) in sum_sq.iter().zip(&hits).enumerate() {
                assert_eq!(h, expected_hits, "len={len} idx={idx}: hits={h}");
                assert!(
                    (s - OVERLAP_SUM).abs() < TOL,
                    "len={len} idx={idx}: sum_sq={s}"
                );
            }
        }
    }

    #[test]
    fn phase_roundtrip_edges_and_hops() {
        let mut x = vec![0i16; 8195];
        for i in [0, 255, 256, 257, 4095, 4096, 8194] {
            x[i] = 30000;
        }
        assert_unity("multi_impulse", &x);

        let nyquist: Vec<i16> = (0..2 * N + 1)
            .map(|i| if i % 2 == 0 { i16::MIN } else { i16::MAX })
            .collect();
        assert_unity("nyquist", &nyquist);

        for len in EDGE_LENS {
            for level in [i16::MIN, i16::MAX] {
                let dc = vec![level; len];
                assert_unity("dc_fullscale", &dc);
            }
        }
    }

    #[test]
    fn impulses_at_first_last_and_hop_boundaries() {
        for len in EDGE_LENS.into_iter().filter(|&n| n > 0) {
            let mut positions = vec![0, len - 1];
            for pos in [STEP - 1, STEP, STEP + 1, N - 1, N] {
                if pos < len && !positions.contains(&pos) {
                    positions.push(pos);
                }
            }
            for pos in positions {
                for amp in [i16::MIN, i16::MAX] {
                    let mut x = vec![0i16; len];
                    x[pos] = amp;
                    assert_unity("impulse", &x);
                }
            }
        }
    }

    #[test]
    fn silence_unity_and_filtered() {
        for len in EDGE_LENS.into_iter().chain([8195]) {
            let x = vec![0i16; len];
            assert_unity("silence_unity", &x);
        }
        let x = vec![0i16; 8195];
        let bytes = to_s16le(&x);
        let mut out = vec![0.0f32; x.len()];
        render(&bytes, &mut out, 1.0, 0.2, 11200.0);
        for (idx, &dst) in out.iter().enumerate() {
            assert!(
                dst.is_finite() && (dst as f64).abs() < TOL,
                "silence_filtered idx={idx}: actual={dst}"
            );
        }
    }
}

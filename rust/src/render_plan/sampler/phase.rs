//! Phase-preserving STFT for bounded mono 48 kHz signed PCM16LE assets.
use std::f64::consts::TAU;
const N: usize = 2048;
const STEP: usize = N / 8;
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
    let roots: Vec<_> = (0..N)
        .map(|i| {
            let (s, c) = (TAU * i as f64 / N as f64).sin_cos();
            (c, s)
        })
        .collect();
    let win: Vec<_> = roots.iter().map(|(c, _)| 0.5 - 0.5 * c).collect();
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
    for end in (STEP..out.len() + N).step_by(STEP) {
        let lo = N.saturating_sub(end);
        let hi = N - (end.saturating_sub(out.len()));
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
            out[end + j - N] += (win[j] * a[j].0 / (3. * N as f64)) as f32 * gain;
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn phase_roundtrip_edges_and_hops() {
        let mut x = vec![0i16; 8195];
        for i in [0, 255, 256, 257, 4095, 4096, 8194] {
            x[i] = 30000;
        }
        let b: Vec<_> = x.iter().flat_map(|s| s.to_le_bytes()).collect();
        let mut y = vec![0.; x.len()];
        render(&b, &mut y, 1., 0., 0.);
        for (p, q) in x.iter().zip(y) {
            assert!((*p as f32 / 32768. - q).abs() < 1e-6)
        }
    }
}

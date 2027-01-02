//! Streaming PCM16 WAV analysis (parity with `hem analyze`, with agent-oriented metrics).
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::OnceLock;

const BLOCK_BYTES: usize = 64 * 1024;
const MIN_SAMPLE_RATE: u32 = 4_000;
const MAX_SAMPLE_RATE: u32 = 384_000;
// Only worth spawning two scoped workers for stereo files of at least one second.
const PARALLEL_STEREO_MIN_FRAMES: u64 = 48_000;
// 65_536 stereo frames = 256 KiB input buffer; two 512 KiB y^2 vectors keep
// peak memory bounded regardless of file length while amortizing thread setup.
const STEREO_CHUNK_FRAMES: usize = 65_536;

// ITU-R BS.1770-4 K-weighting filter design parameters (Brecht De Man, 2018):
// bilinear transform via K = tan(pi * f0 / fs).
const SHELF_F0: f64 = 1681.974450955533;
const SHELF_GAIN_DB: f64 = 3.999843853973347;
const SHELF_Q: f64 = 0.7071752369554196;
const SHELF_VB_EXP: f64 = 0.4996667741545416;

const RLB_F0: f64 = 38.13547087602444;
const RLB_Q: f64 = 0.5003270373238773;

const LUFS_OFFSET: f64 = -0.691;
const ABS_GATE_LUFS: f64 = -70.0;
const REL_GATE_LU: f64 = -10.0;

// Keep exact block energies for files up to ~1.8 h (512 KiB); spill to a fixed-size
// 0.01 LU histogram (240 KiB) for longer files so memory remains strictly bounded.
const MAX_EXACT_BLOCKS: usize = 65_536;
const HIST_MIN_LUFS: f64 = -70.0;
const HIST_MAX_LUFS: f64 = 30.0;
const HIST_BINS: usize = 10_000;
const HIST_BINS_PER_LU: f64 = HIST_BINS as f64 / (HIST_MAX_LUFS - HIST_MIN_LUFS);

#[derive(Clone, Copy, Default)]
struct NeumaierSum {
    sum: f64,
    comp: f64,
}
impl NeumaierSum {
    fn add(&mut self, x: f64) {
        let t = self.sum + x;
        if self.sum.abs() >= x.abs() {
            self.comp += (self.sum - t) + x;
        } else {
            self.comp += (x - t) + self.sum;
        }
        self.sum = t;
    }
    fn total(self) -> f64 {
        self.sum + self.comp
    }
}

#[derive(Clone, Copy)]
struct Biquad {
    b0: f64,
    b1: f64,
    b2: f64,
    a1: f64,
    a2: f64,
    z1: f64,
    z2: f64,
}
impl Biquad {
    fn process(&mut self, x: f64) -> f64 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
    /// BS.1770-4 Stage 1 high-shelf pre-filter using De Man's bilinear transform formula.
    fn high_shelf(rate: f64) -> Self {
        let k = (std::f64::consts::PI * SHELF_F0 / rate).tan();
        let vh = 10.0_f64.powf(SHELF_GAIN_DB / 20.0);
        let vb = vh.powf(SHELF_VB_EXP);
        let k2 = k * k;
        let k_q = k / SHELF_Q;
        let a0 = 1.0 + k_q + k2;
        Self {
            b0: (vh + vb * k_q + k2) / a0,
            b1: 2.0 * (k2 - vh) / a0,
            b2: (vh - vb * k_q + k2) / a0,
            a1: 2.0 * (k2 - 1.0) / a0,
            a2: (1.0 - k_q + k2) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }
    /// BS.1770-4 Stage 2 RLB high-pass filter using De Man's bilinear transform formula.
    fn high_pass(rate: f64) -> Self {
        let k = (std::f64::consts::PI * RLB_F0 / rate).tan();
        let k2 = k * k;
        let k_q = k / RLB_Q;
        let a0 = 1.0 + k_q + k2;
        Self {
            b0: 1.0,
            b1: -2.0,
            b2: 1.0,
            a1: 2.0 * (k2 - 1.0) / a0,
            a2: (1.0 - k_q + k2) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }
}

fn energy_to_lufs(energy: f64) -> f64 {
    LUFS_OFFSET + 10.0 * energy.log10()
}

fn hist_bin(lufs: f64) -> Option<usize> {
    if !lufs.is_finite() || lufs <= HIST_MIN_LUFS || lufs >= HIST_MAX_LUFS {
        return None;
    }
    let idx = ((lufs - HIST_MIN_LUFS) * HIST_BINS_PER_LU) as usize;
    Some(idx.min(HIST_BINS - 1))
}

struct LoudnessHistogram {
    counts: Vec<u64>,
    sums: Vec<NeumaierSum>,
    overflow_count: u64,
    overflow_sum: NeumaierSum,
}
impl LoudnessHistogram {
    fn new() -> Self {
        Self {
            counts: vec![0; HIST_BINS],
            sums: vec![NeumaierSum::default(); HIST_BINS],
            overflow_count: 0,
            overflow_sum: NeumaierSum::default(),
        }
    }
    fn push(&mut self, energy: f64) {
        if !energy.is_finite() || energy <= 0.0 {
            return;
        }
        let lufs = energy_to_lufs(energy);
        if !lufs.is_finite() || lufs <= ABS_GATE_LUFS {
            return;
        }
        if let Some(bin) = hist_bin(lufs) {
            self.counts[bin] += 1;
            self.sums[bin].add(energy);
        } else if lufs >= HIST_MAX_LUFS {
            self.overflow_count += 1;
            self.overflow_sum.add(energy);
        }
    }
    fn integrated_loudness(&self) -> Option<f64> {
        let mut abs_count = self.overflow_count;
        let mut abs_sum = NeumaierSum::default();
        if self.overflow_count > 0 {
            abs_sum.add(self.overflow_sum.total());
        }
        for (i, &count) in self.counts.iter().enumerate() {
            if count > 0 {
                abs_count += count;
                abs_sum.add(self.sums[i].total());
            }
        }
        if abs_count == 0 {
            return None;
        }
        let abs_mean = abs_sum.total() / abs_count as f64;
        if !abs_mean.is_finite() || abs_mean <= 0.0 {
            return None;
        }
        let rel_gate = energy_to_lufs(abs_mean) + REL_GATE_LU;
        let mut kept_count = 0u64;
        let mut kept_sum = NeumaierSum::default();
        for (i, &count) in self.counts.iter().enumerate() {
            if count > 0 {
                let bin_center = HIST_MIN_LUFS + (i as f64 + 0.5) / HIST_BINS_PER_LU;
                if bin_center > rel_gate {
                    kept_count += count;
                    kept_sum.add(self.sums[i].total());
                }
            }
        }
        if self.overflow_count > 0 && HIST_MAX_LUFS > rel_gate {
            kept_count += self.overflow_count;
            kept_sum.add(self.overflow_sum.total());
        }
        if kept_count == 0 {
            return None;
        }
        let mean = kept_sum.total() / kept_count as f64;
        if !mean.is_finite() || mean <= 0.0 {
            return None;
        }
        Some(energy_to_lufs(mean))
    }
}

enum LoudnessAccumulator {
    Exact(Vec<f64>),
    Histogram(LoudnessHistogram),
}
impl LoudnessAccumulator {
    fn new() -> Self {
        Self::Exact(Vec::new())
    }
    fn push(&mut self, energy: f64) {
        if !energy.is_finite() || energy <= 0.0 || energy_to_lufs(energy) <= ABS_GATE_LUFS {
            return;
        }
        if let Self::Exact(values) = self {
            if values.len() < MAX_EXACT_BLOCKS {
                values.push(energy);
                return;
            }
            let mut hist = LoudnessHistogram::new();
            for v in std::mem::take(values) {
                hist.push(v);
            }
            hist.push(energy);
            *self = Self::Histogram(hist);
            return;
        }
        if let Self::Histogram(hist) = self {
            hist.push(energy);
        }
    }
    fn integrated_loudness(&self) -> Option<f64> {
        match self {
            Self::Exact(values) => integrated_loudness(values),
            Self::Histogram(hist) => hist.integrated_loudness(),
        }
    }
}

enum BlockEnergyMeter {
    /// Four 100 ms sub-blocks when `rate % 10 == 0`: O(1) memory and no subtraction drift.
    SubBlocks {
        hop: usize,
        window: usize,
        blocks: [f64; 4],
        filled: usize,
        next_slot: usize,
        cur_sum: NeumaierSum,
        cur_len: usize,
        emitted: bool,
    },
    /// General window for rates not divisible by 10 (bounded by `0.4 * MAX_SAMPLE_RATE`).
    Ring {
        window: usize,
        hop: usize,
        ring: VecDeque<f64>,
        done: u64,
        emitted: bool,
    },
}
impl BlockEnergyMeter {
    fn new(rate: u32) -> Self {
        let rate_u64 = rate as u64;
        if rate % 10 == 0 {
            let hop = (rate_u64 / 10) as usize;
            let window = hop * 4;
            Self::SubBlocks {
                hop,
                window,
                blocks: [0.0; 4],
                filled: 0,
                next_slot: 0,
                cur_sum: NeumaierSum::default(),
                cur_len: 0,
                emitted: false,
            }
        } else {
            let window = ((rate_u64 * 2) / 5).max(1) as usize;
            let hop = (rate_u64 / 10).max(1) as usize;
            Self::Ring {
                window,
                hop,
                ring: VecDeque::new(),
                done: 0,
                emitted: false,
            }
        }
    }
    fn push(&mut self, frame_energy: f64, out: &mut LoudnessAccumulator) {
        match self {
            Self::SubBlocks {
                hop,
                window,
                blocks,
                filled,
                next_slot,
                cur_sum,
                cur_len,
                emitted,
            } => {
                cur_sum.add(frame_energy);
                *cur_len += 1;
                if *cur_len == *hop {
                    blocks[*next_slot] = cur_sum.total().max(0.0);
                    *next_slot = (*next_slot + 1) % 4;
                    if *filled < 4 {
                        *filled += 1;
                    }
                    *cur_sum = NeumaierSum::default();
                    *cur_len = 0;
                    if *filled == 4 {
                        let mut total = NeumaierSum::default();
                        for &b in blocks.iter() {
                            total.add(b);
                        }
                        out.push(total.total().max(0.0) / (*window as f64));
                        *emitted = true;
                    }
                }
            }
            Self::Ring {
                window,
                hop,
                ring,
                done,
                emitted,
            } => {
                if ring.len() == *window {
                    ring.pop_front();
                }
                ring.push_back(frame_energy);
                *done += 1;
                if ring.len() == *window && (*done - *window as u64) % (*hop as u64) == 0 {
                    let mut total = NeumaierSum::default();
                    for &e in ring.iter() {
                        total.add(e);
                    }
                    out.push(total.total().max(0.0) / (*window as f64));
                    *emitted = true;
                }
            }
        }
    }
    fn finish(&mut self, out: &mut LoudnessAccumulator) {
        match self {
            Self::SubBlocks {
                hop,
                blocks,
                filled,
                cur_sum,
                cur_len,
                emitted,
                ..
            } => {
                if !*emitted {
                    let mut total = NeumaierSum::default();
                    for &b in &blocks[..*filled] {
                        total.add(b);
                    }
                    total.add(cur_sum.total());
                    let count = (*filled as u64) * (*hop as u64) + (*cur_len as u64);
                    if count > 0 {
                        out.push(total.total().max(0.0) / (count as f64));
                    }
                }
            }
            Self::Ring { ring, emitted, .. } => {
                if !*emitted && !ring.is_empty() {
                    let mut total = NeumaierSum::default();
                    for &e in ring.iter() {
                        total.add(e);
                    }
                    out.push(total.total().max(0.0) / (ring.len() as f64));
                }
            }
        }
    }
}

fn u16(b: &[u8]) -> u16 {
    u16::from_le_bytes([b[0], b[1]])
}
fn u32(b: &[u8]) -> u32 {
    u32::from_le_bytes([b[0], b[1], b[2], b[3]])
}
fn round_to(v: f64, d: i32) -> f64 {
    let f = 10f64.powi(d);
    let r = (v * f).round() / f;
    if r == 0.0 { 0.0 } else { r }
}

/// 16-tap, four-phase windowed-sinc reconstruction. Each phase is normalized
/// independently; endpoint extension is constant, avoiding artificial edge ramps.
fn sinc(x: f64) -> f64 {
    if x.abs() < 1e-12 {
        1.0
    } else {
        (std::f64::consts::PI * x).sin() / (std::f64::consts::PI * x)
    }
}
fn fir4_coeffs() -> &'static [[f64; 16]; 4] {
    static COEFFS: OnceLock<[[f64; 16]; 4]> = OnceLock::new();
    COEFFS.get_or_init(|| {
        let mut phases = [[0.0; 16]; 4];
        for (phase, coeffs) in phases.iter_mut().enumerate() {
            let center = 7.0 + phase as f64 / 4.0;
            let mut norm = 0.0;
            for (i, c) in coeffs.iter_mut().enumerate() {
                let x = i as f64 - center;
                let window = if x.abs() <= 8.0 {
                    0.42 + 0.5 * (std::f64::consts::PI * x / 8.0).cos()
                        + 0.08 * (std::f64::consts::PI * x / 4.0).cos()
                } else {
                    0.0
                };
                *c = sinc(x) * window;
                norm += *c;
            }
            for c in coeffs {
                *c /= norm;
            }
        }
        phases
    })
}
fn fir4_peak(history: &mut VecDeque<f64>, sample: f64) -> f64 {
    if history.is_empty() {
        history.resize(16, sample);
    } else {
        history.pop_front();
        history.push_back(sample);
    }
    let mut peak: f64 = 0.0;
    for coeffs in fir4_coeffs() {
        let y = history.iter().zip(coeffs).map(|(s, c)| s * c).sum::<f64>();
        peak = peak.max(y.abs());
    }
    peak
}

fn join_pair<A: Send, B: Send>(
    a: impl FnOnce() -> A + Send,
    b: impl FnOnce() -> B + Send,
) -> (A, B) {
    std::thread::scope(|scope| {
        let ha = scope.spawn(a);
        let hb = scope.spawn(b);
        (
            ha.join().expect("analysis worker panicked"),
            hb.join().expect("analysis worker panicked"),
        )
    })
}

struct ChannelDsp {
    shelf: Biquad,
    rlb: Biquad,
    tp_history: VecDeque<f64>,
    last: f64,
    true_peak: f64,
}

impl ChannelDsp {
    fn new(rate: f64) -> Self {
        Self {
            shelf: Biquad::high_shelf(rate),
            rlb: Biquad::high_pass(rate),
            tp_history: VecDeque::with_capacity(16),
            last: 0.0,
            true_peak: 0.0,
        }
    }

    /// Per-channel DSP for one sample: FIR true peak, K-weighting and y^2.
    /// Mirrors the exact operation order of the sequential reference loop.
    fn process(&mut self, x: f64) -> f64 {
        self.true_peak = self.true_peak.max(fir4_peak(&mut self.tp_history, x));
        self.last = x;
        let shelf = self.shelf.process(x);
        let y = self.rlb.process(shelf);
        y * y
    }
}

fn process_channel_chunk(
    state: &mut ChannelDsp,
    chunk: &[u8],
    align: usize,
    channel: usize,
) -> Vec<f64> {
    let mut y_sq = Vec::with_capacity(chunk.len() / align);
    for frame in chunk.chunks_exact(align) {
        let raw = i16::from_le_bytes([frame[2 * channel], frame[2 * channel + 1]]);
        let x = raw as f64 / 32768.0;
        y_sq.push(state.process(x));
    }
    y_sq
}

pub fn analyze_wav(path: &Path) -> Result<Value, String> {
    analyze_wav_impl(path, true)
}

fn analyze_wav_impl(path: &Path, allow_parallel: bool) -> Result<Value, String> {
    let mut f = File::open(path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    let file_len = f
        .metadata()
        .map_err(|e| format!("cannot read {}: {e}", path.display()))?
        .len();
    let mut head = [0u8; 12];
    f.read_exact(&mut head).map_err(|_| "not a WAV file")?;
    if &head[..4] != b"RIFF" || &head[8..] != b"WAVE" {
        return Err("not a WAV file".into());
    }
    let riff_end = 8u64 + u32(&head[4..8]) as u64;
    if riff_end < 12 || riff_end > file_len {
        return Err("truncated WAV RIFF chunk".into());
    }
    let mut pos = 12u64;
    let mut fmt = None;
    let mut data = None;
    while pos < riff_end {
        if riff_end - pos < 8 {
            return Err("truncated WAV chunk header".into());
        }
        f.seek(SeekFrom::Start(pos)).map_err(|e| e.to_string())?;
        let mut ch = [0u8; 8];
        f.read_exact(&mut ch)
            .map_err(|_| "truncated WAV chunk header")?;
        let size = u32(&ch[4..]) as u64;
        let body = pos + 8;
        let end = body.checked_add(size).ok_or("invalid WAV chunk size")?;
        let padded = end.checked_add(size % 2).ok_or("invalid WAV chunk size")?;
        if padded > riff_end {
            return Err("truncated WAV chunk".into());
        }
        if &ch[..4] == b"fmt " {
            if size < 16 {
                return Err("truncated WAV fmt chunk".into());
            }
            let mut b = [0u8; 16];
            f.read_exact(&mut b)
                .map_err(|_| "truncated WAV fmt chunk")?;
            fmt = Some((
                u16(&b),
                u16(&b[2..]),
                u32(&b[4..]),
                u32(&b[8..]),
                u16(&b[12..]),
                u16(&b[14..]),
            ));
        } else if &ch[..4] == b"data" && data.is_none() {
            data = Some((body, size));
        }
        pos = padded;
    }
    let (format, channels, rate, byte_rate, align, bits) = fmt.ok_or("WAV missing fmt/data")?;
    let (data_pos, data_len) = data.ok_or("WAV missing fmt/data")?;
    if format != 1 || bits != 16 {
        return Err("only PCM16 WAV supported".into());
    }
    if channels != 1 && channels != 2 {
        return Err("only mono or stereo WAV supported".into());
    }
    if rate < MIN_SAMPLE_RATE || rate > MAX_SAMPLE_RATE {
        return Err(format!(
            "unsupported WAV sample rate {rate} Hz (supported range: {MIN_SAMPLE_RATE}..={MAX_SAMPLE_RATE})"
        ));
    }
    let expected_align = channels
        .checked_mul(2)
        .ok_or("invalid WAV block alignment")?;
    if align != expected_align
        || byte_rate
            != rate
                .checked_mul(align as u32)
                .ok_or("invalid WAV byte rate")?
    {
        return Err("invalid WAV block alignment or byte rate".into());
    }
    if data_len % align as u64 != 0 {
        return Err("WAV data is not aligned to complete frames".into());
    }
    let frames = data_len / align as u64;
    let mut peak = 0f64;
    let mut sum_sq = NeumaierSum::default();
    let mut dc0 = NeumaierSum::default();
    let mut clipped = 0u64;
    let mut quiet = 0u64;
    let mut corr = [NeumaierSum::default(); 3];
    let mut meter = BlockEnergyMeter::new(rate);
    let mut loudness = LoudnessAccumulator::new();
    let mut true_peak = 0f64;
    let parallel_stereo = allow_parallel && channels == 2 && frames >= PARALLEL_STEREO_MIN_FRAMES;
    if parallel_stereo {
        let align_usize = align as usize;
        let mut left = ChannelDsp::new(rate as f64);
        let mut right = ChannelDsp::new(rate as f64);
        let mut buf = vec![0u8; STEREO_CHUNK_FRAMES * align_usize];
        let mut done = 0u64;
        f.seek(SeekFrom::Start(data_pos))
            .map_err(|e| e.to_string())?;
        while done < frames {
            let chunk_frames = ((frames - done) as usize).min(STEREO_CHUNK_FRAMES);
            let want = chunk_frames * align_usize;
            let mut read = 0usize;
            while read < want {
                let n = f
                    .read(&mut buf[read..want])
                    .map_err(|e| format!("cannot read WAV data: {e}"))?;
                if n == 0 {
                    return Err("truncated WAV data".into());
                }
                read += n;
            }
            let chunk = &buf[..want];
            let left_ref = &mut left;
            let right_ref = &mut right;
            let (left_y_sq, right_y_sq) = join_pair(
                move || process_channel_chunk(left_ref, chunk, align_usize, 0),
                move || process_channel_chunk(right_ref, chunk, align_usize, 1),
            );
            // Merge per-frame in the exact sequential order: L then R per frame,
            // then stereo correlation terms, then the BS.1770 block meter.
            for (i, frame) in chunk.chunks_exact(align_usize).enumerate() {
                let raw_l = i16::from_le_bytes([frame[0], frame[1]]);
                let raw_r = i16::from_le_bytes([frame[2], frame[3]]);
                let xl = raw_l as f64 / 32768.0;
                let xr = raw_r as f64 / 32768.0;

                let al = xl.abs();
                peak = peak.max(al);
                sum_sq.add(xl * xl);
                dc0.add(xl);
                if raw_clipped(frame, 0) {
                    clipped += 1;
                }
                if al < 0.001 {
                    quiet += 1;
                }

                let ar = xr.abs();
                peak = peak.max(ar);
                sum_sq.add(xr * xr);
                if raw_clipped(frame, 1) {
                    clipped += 1;
                }
                if ar < 0.001 {
                    quiet += 1;
                }

                corr[0].add(xl * xl);
                corr[1].add(xr * xr);
                corr[2].add(xl * xr);

                let mut frame_energy = 0.0f64;
                frame_energy += left_y_sq[i];
                frame_energy += right_y_sq[i];
                meter.push(frame_energy, &mut loudness);
            }
            done += chunk_frames as u64;
        }
        if frames > 0 {
            for _ in 0..8 {
                left.true_peak = left.true_peak.max(fir4_peak(&mut left.tp_history, left.last));
            }
            for _ in 0..8 {
                right.true_peak = right.true_peak.max(fir4_peak(&mut right.tp_history, right.last));
            }
        }
        true_peak = left.true_peak.max(right.true_peak);
    } else {
        let mut filters: Vec<(Biquad, Biquad)> = (0..channels)
            .map(|_| {
                (
                    Biquad::high_shelf(rate as f64),
                    Biquad::high_pass(rate as f64),
                )
            })
            .collect();
        // FIR reconstruction is still an estimate (finite window and 4x phase grid).
        let mut tp_history: Vec<VecDeque<f64>> = (0..channels)
            .map(|_| VecDeque::with_capacity(16))
            .collect();
        let mut last = [0.0; 2];
        let mut buf = vec![0u8; BLOCK_BYTES + (align as usize)];
        let mut carry = 0usize;
        let mut done = 0u64;
        f.seek(SeekFrom::Start(data_pos))
            .map_err(|e| e.to_string())?;
        while done < frames {
            let remaining = (frames - done) * align as u64;
            let cap = remaining.min(BLOCK_BYTES as u64).max(1) as usize;
            let n = f
                .read(&mut buf[carry..carry + cap])
                .map_err(|e| format!("cannot read WAV data: {e}"))?;
            if n == 0 {
                return Err("truncated WAV data".into());
            }
            let total = carry + n;
            let usable = total - (total % align as usize);
            for frame in buf[..usable].chunks_exact(align as usize) {
                let mut x = [0f64; 2];
                for c in 0..channels as usize {
                    let raw = i16::from_le_bytes([frame[2 * c], frame[2 * c + 1]]);
                    x[c] = raw as f64 / 32768.0;
                }
                let mut frame_energy = 0.0f64;
                for c in 0..channels as usize {
                    let a = x[c].abs();
                    peak = peak.max(a);
                    sum_sq.add(x[c] * x[c]);
                    if c == 0 {
                        dc0.add(x[c]);
                    }
                    if raw_clipped(frame, c) {
                        clipped += 1;
                    }
                    if a < 0.001 {
                        quiet += 1;
                    }
                    true_peak = true_peak.max(fir4_peak(&mut tp_history[c], x[c]));
                    last[c] = x[c];
                    let shelf = filters[c].0.process(x[c]);
                    let y = filters[c].1.process(shelf);
                    frame_energy += y * y;
                }
                if channels == 2 {
                    corr[0].add(x[0] * x[0]);
                    corr[1].add(x[1] * x[1]);
                    corr[2].add(x[0] * x[1]);
                }
                meter.push(frame_energy, &mut loudness);
                done += 1;
            }
            carry = total - usable;
            buf.copy_within(usable..total, 0);
        }
        if done != frames {
            return Err("truncated WAV data".into());
        }
        if frames > 0 {
            for c in 0..channels as usize {
                for _ in 0..8 {
                    true_peak = true_peak.max(fir4_peak(&mut tp_history[c], last[c]));
                }
            }
        }
    }
    // BS.1770 absolute gate (-70 LUFS), then relative gate (-10 LU); short files use one available block.
    meter.finish(&mut loudness);
    let n = frames * channels as u64;
    let rms = (sum_sq.total().max(0.0) / n.max(1) as f64).sqrt();
    let lufs = loudness.integrated_loudness();
    let c0 = corr[0].total().max(0.0);
    let c1 = corr[1].total().max(0.0);
    let corr_denom = (c0 * c1).sqrt();
    let corr_value = if channels == 2 && corr_denom > 0.0 && corr_denom.is_finite() {
        Some((corr[2].total() / corr_denom).clamp(-1.0, 1.0))
    } else {
        None
    };
    let file = std::fs::canonicalize(path)
        .map(|p| p.display().to_string())
        .unwrap_or_else(|_| path.display().to_string());
    Ok(json!({
        "file": file,
        "channels": channels,
        "sampleRate": rate,
        "frames": frames,
        "durationSec": round_to(frames as f64 / rate as f64, 3),
        "peak": round_to(peak, 4),
        "peakDb": db(peak),
        "rms": round_to(rms, 4),
        "rmsDb": db(rms),
        "silentPct": round_to(quiet as f64 / n.max(1) as f64 * 100.0, 1),
        "integratedLoudnessLufs": lufs.map(|v| round_to(v, 2)),
        "loudnessStandard": "ITU-R BS.1770-4; K-weighted; 400 ms blocks/100 ms hop; -70 LUFS absolute and -10 LU relative gates",
        "truePeak": round_to(true_peak, 4),
        "truePeakDb": db(true_peak),
        "truePeakMethod": "estimated 4x, 16-tap Blackman-windowed-sinc polyphase FIR; finite-length estimate, not a standards-certified meter",
        "clippedSamples": clipped,
        "clippingPct": round_to(clipped as f64 / n.max(1) as f64 * 100.0, 3),
        "dcOffset": round_to(dc0.total() / frames.max(1) as f64, 6),
        "crestFactorDb": if rms > 0.0 && peak > 0.0 { Some(round_to(20.0 * (peak / rms).log10(), 2)) } else { None },
        "stereoCorrelation": corr_value,
        "analysisNotes": [
            "PCM16 sample metrics are exact for decoded samples; true peak is an estimate.",
            "Stereo loudness uses equal channel weights; surround layouts are rejected."
        ]
    }))
}

fn raw_clipped(frame: &[u8], c: usize) -> bool {
    let s = i16::from_le_bytes([frame[2 * c], frame[2 * c + 1]]);
    s == i16::MIN || s == i16::MAX
}
fn db(v: f64) -> Option<f64> {
    if v > 0.0 && v.is_finite() {
        Some(round_to(20.0 * v.log10(), 2))
    } else {
        None
    }
}
fn integrated_loudness(e: &[f64]) -> Option<f64> {
    let mut absolute = Vec::new();
    let mut abs_sum = NeumaierSum::default();
    for &x in e {
        if x.is_finite() && x > 0.0 && energy_to_lufs(x) > ABS_GATE_LUFS {
            absolute.push(x);
            abs_sum.add(x);
        }
    }
    if absolute.is_empty() {
        return None;
    }
    let abs_mean = abs_sum.total() / absolute.len() as f64;
    if !abs_mean.is_finite() || abs_mean <= 0.0 {
        return None;
    }
    let gate = energy_to_lufs(abs_mean) + REL_GATE_LU;
    let mut kept_count = 0usize;
    let mut kept_sum = NeumaierSum::default();
    for x in absolute {
        if energy_to_lufs(x) > gate {
            kept_count += 1;
            kept_sum.add(x);
        }
    }
    if kept_count == 0 {
        return None;
    }
    let mean = kept_sum.total() / kept_count as f64;
    if !mean.is_finite() || mean <= 0.0 {
        return None;
    }
    Some(energy_to_lufs(mean))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use std::sync::atomic::{AtomicU64, Ordering};
    static C: AtomicU64 = AtomicU64::new(0);

    fn wav_with_rate(ch: u16, rate: u32, samples: &[i16]) -> Vec<u8> {
        let d = samples.len() * 2;
        let mut b = Vec::new();
        b.extend_from_slice(b"RIFF");
        b.extend_from_slice(&((36 + d) as u32).to_le_bytes());
        b.extend_from_slice(b"WAVEfmt ");
        b.extend_from_slice(&16u32.to_le_bytes());
        b.extend_from_slice(&1u16.to_le_bytes());
        b.extend_from_slice(&ch.to_le_bytes());
        b.extend_from_slice(&rate.to_le_bytes());
        b.extend_from_slice(&rate.wrapping_mul(ch as u32 * 2).to_le_bytes());
        b.extend_from_slice(&(ch * 2).to_le_bytes());
        b.extend_from_slice(&16u16.to_le_bytes());
        b.extend_from_slice(b"data");
        b.extend_from_slice(&(d as u32).to_le_bytes());
        for x in samples {
            b.extend_from_slice(&x.to_le_bytes());
        }
        b
    }
    fn wav(ch: u16, samples: &[i16]) -> Vec<u8> {
        wav_with_rate(ch, 48000, samples)
    }
    fn analyze(b: &[u8]) -> Result<Value, String> {
        let p = std::env::temp_dir().join(format!(
            "hemiola-analyze-{}-{}.wav",
            std::process::id(),
            C.fetch_add(1, Ordering::Relaxed)
        ));
        let mut f = File::create(&p).unwrap();
        f.write_all(b).unwrap();
        drop(f);
        let r = analyze_wav(&p);
        let _ = std::fs::remove_file(p);
        r
    }
    fn measure_in_memory(
        rate: u32,
        channels: usize,
        frames: usize,
        mut sample: impl FnMut(usize, usize) -> f64,
    ) -> Option<f64> {
        let mut filters: Vec<(Biquad, Biquad)> = (0..channels)
            .map(|_| {
                (
                    Biquad::high_shelf(rate as f64),
                    Biquad::high_pass(rate as f64),
                )
            })
            .collect();
        let mut meter = BlockEnergyMeter::new(rate);
        let mut loudness = LoudnessAccumulator::new();
        for i in 0..frames {
            let mut frame_energy = 0.0;
            for c in 0..channels {
                let x = sample(i, c);
                let shelf = filters[c].0.process(x);
                let y = filters[c].1.process(shelf);
                frame_energy += y * y;
            }
            meter.push(frame_energy, &mut loudness);
        }
        meter.finish(&mut loudness);
        loudness.integrated_loudness()
    }
    fn biquad_mag_sq(f: &Biquad, freq: f64, rate: f64) -> f64 {
        let w = 2.0 * std::f64::consts::PI * freq / rate;
        let c1 = w.cos();
        let s1 = w.sin();
        let c2 = (2.0 * w).cos();
        let s2 = (2.0 * w).sin();
        let nr = f.b0 + f.b1 * c1 + f.b2 * c2;
        let ni = -(f.b1 * s1 + f.b2 * s2);
        let dr = 1.0 + f.a1 * c1 + f.a2 * c2;
        let di = -(f.a1 * s1 + f.a2 * s2);
        (nr * nr + ni * ni) / (dr * dr + di * di)
    }

    #[test]
    fn numeric_mono_preserves_v1() {
        let v = analyze(&wav(1, &[0, 16384, -16384, 0])).unwrap();
        assert_eq!(v["peak"], 0.5);
        assert_eq!(v["rms"], 0.3536);
        assert_eq!(v["silentPct"], 50.0);
        assert!(v["integratedLoudnessLufs"].is_number());
    }
    #[test]
    fn silence_metrics_are_null_or_zero() {
        let v = analyze(&wav(1, &[0; 48000])).unwrap();
        assert!(v["rmsDb"].is_null());
        assert!(v["integratedLoudnessLufs"].is_null());
        assert_eq!(v["truePeak"], 0.0);
        assert_eq!(v["clippedSamples"], 0);
    }
    #[test]
    fn stereo_correlation_and_clipping() {
        let v = analyze(&wav(2, &[32767, 32767, 0, 0])).unwrap();
        assert_eq!(v["stereoCorrelation"], 1.0);
        assert_eq!(v["clippedSamples"], 2);
    }
    #[test]
    fn fir_true_peak_detects_inter_sample_overshoot() {
        let samples = [0i16, 32767, 32767, 0];
        let mut history = VecDeque::new();
        let mut peak = 0.0f64;
        for s in samples {
            peak = peak.max(fir4_peak(&mut history, s as f64 / 32768.0));
        }
        for _ in 0..8 {
            peak = peak.max(fir4_peak(&mut history, 0.0));
        }
        assert!(
            peak > 1.20 && peak < 1.27,
            "expected FIR overshoot near 1.25, got {peak}"
        );
    }
    #[test]
    fn rejects_partial_frame_and_truncated_riff() {
        let mut b = wav(2, &[1]);
        b.pop();
        assert!(analyze(&b).unwrap_err().contains("truncated WAV"));
        let mut b = wav(1, &[1]);
        b[4..8].copy_from_slice(&999u32.to_le_bytes());
        assert!(analyze(&b).is_err());
    }

    #[test]
    fn k_weighting_matches_bs1770_4_48k_reference() {
        let shelf = Biquad::high_shelf(48_000.0);
        let rlb = Biquad::high_pass(48_000.0);
        let tol = 1e-10;
        assert!(
            (shelf.b0 - 1.53512485958697).abs() < tol,
            "shelf b0={}",
            shelf.b0
        );
        assert!(
            (shelf.b1 - (-2.69169618940638)).abs() < tol,
            "shelf b1={}",
            shelf.b1
        );
        assert!(
            (shelf.b2 - 1.19839281085285).abs() < tol,
            "shelf b2={}",
            shelf.b2
        );
        assert!(
            (shelf.a1 - (-1.69065929318241)).abs() < tol,
            "shelf a1={}",
            shelf.a1
        );
        assert!(
            (shelf.a2 - 0.73248077421585).abs() < tol,
            "shelf a2={}",
            shelf.a2
        );

        assert!((rlb.b0 - 1.0).abs() < tol, "rlb b0={}", rlb.b0);
        assert!((rlb.b1 - (-2.0)).abs() < tol, "rlb b1={}", rlb.b1);
        assert!((rlb.b2 - 1.0).abs() < tol, "rlb b2={}", rlb.b2);
        assert!(
            (rlb.a1 - (-1.99004745483398)).abs() < tol,
            "rlb a1={}",
            rlb.a1
        );
        assert!((rlb.a2 - 0.99007225036621).abs() < tol, "rlb a2={}", rlb.a2);
    }

    #[test]
    fn k_weighting_supported_rates_are_finite_and_stable() {
        let rates = [
            4_000, 8_000, 11_025, 16_000, 22_050, 24_000, 32_000, 44_100, 48_000, 88_200, 96_000,
            176_400, 192_000, 352_800, 384_000,
        ];
        let shelf_nyquist_expected = 10.0_f64.powf(SHELF_GAIN_DB / 20.0);
        for rate in rates {
            let r = rate as f64;
            let shelf = Biquad::high_shelf(r);
            let rlb = Biquad::high_pass(r);
            for f in [shelf, rlb] {
                assert!(
                    f.b0.is_finite()
                        && f.b1.is_finite()
                        && f.b2.is_finite()
                        && f.a1.is_finite()
                        && f.a2.is_finite(),
                    "non-finite coeff at {rate} Hz"
                );
                assert!(f.a2.abs() < 1.0, "unstable a2 at {rate} Hz: {}", f.a2);
                assert!(1.0 + f.a1 + f.a2 > 0.0, "unstable DC pole at {rate} Hz");
                assert!(
                    1.0 - f.a1 + f.a2 > 0.0,
                    "unstable Nyquist pole at {rate} Hz"
                );
            }
            let dc_shelf = (shelf.b0 + shelf.b1 + shelf.b2) / (1.0 + shelf.a1 + shelf.a2);
            let nyq_shelf = (shelf.b0 - shelf.b1 + shelf.b2) / (1.0 - shelf.a1 + shelf.a2);
            assert!(
                (dc_shelf - 1.0).abs() < 1e-12,
                "shelf DC gain {dc_shelf} at {rate} Hz"
            );
            assert!(
                (nyq_shelf - shelf_nyquist_expected).abs() < 1e-12,
                "shelf Nyquist gain {nyq_shelf} at {rate} Hz"
            );
            let dc_rlb = (rlb.b0 + rlb.b1 + rlb.b2) / (1.0 + rlb.a1 + rlb.a2);
            assert!(dc_rlb.abs() < 1e-12, "rlb DC gain {dc_rlb} at {rate} Hz");
            if rate >= 16_000 {
                let g1k_db = 10.0
                    * (biquad_mag_sq(&shelf, 1000.0, r) * biquad_mag_sq(&rlb, 1000.0, r)).log10();
                assert!(
                    (g1k_db - 0.697).abs() < 0.1,
                    "unexpected 1 kHz K-weight gain {g1k_db:.4} dB at {rate} Hz"
                );
            }
        }
    }

    #[test]
    fn calibrated_minus_23_lufs_sine_in_memory() {
        let rate = 48_000u32;
        let frames = (rate * 2) as usize;
        let freq = 997.0;
        let amp = 2.0_f64.sqrt() * 10.0_f64.powf(-23.0 / 20.0);
        let lufs = measure_in_memory(rate, 1, frames, |i, _| {
            amp * (2.0 * std::f64::consts::PI * freq * i as f64 / rate as f64).sin()
        })
        .expect("expected finite LUFS for -23 LUFS sine");
        assert!(
            (lufs - (-23.0)).abs() < 0.05,
            "expected -23.00 LUFS calibrated sine, got {lufs:.4}"
        );
    }

    #[test]
    fn silence_and_stereo_plus_3_lu_in_memory() {
        let rate = 48_000u32;
        let frames = (rate * 2) as usize;
        assert!(measure_in_memory(rate, 1, frames, |_, _| 0.0).is_none());
        assert!(measure_in_memory(rate, 2, frames, |_, _| 0.0).is_none());

        let quiet_amp = 2.0_f64.sqrt() * 10.0_f64.powf(-75.0 / 20.0);
        let quiet = measure_in_memory(rate, 1, frames, |i, _| {
            quiet_amp * (2.0 * std::f64::consts::PI * 997.0 * i as f64 / rate as f64).sin()
        });
        assert!(
            quiet.is_none(),
            "expected sub -70 LUFS signal to be gated, got {quiet:?}"
        );

        let amp = 2.0_f64.sqrt() * 10.0_f64.powf(-23.0 / 20.0);
        let mono = measure_in_memory(rate, 1, frames, |i, _| {
            amp * (2.0 * std::f64::consts::PI * 997.0 * i as f64 / rate as f64).sin()
        })
        .unwrap();
        let stereo = measure_in_memory(rate, 2, frames, |i, _| {
            amp * (2.0 * std::f64::consts::PI * 997.0 * i as f64 / rate as f64).sin()
        })
        .unwrap();
        let expected_diff = 10.0 * 2.0_f64.log10();
        assert!(
            ((stereo - mono) - expected_diff).abs() < 1e-9,
            "expected stereo +{expected_diff:.6} LU over mono, got {:.6}",
            stereo - mono
        );
    }

    #[test]
    fn bs1770_gating_absolute_and_relative() {
        let energy = |lufs: f64| 10.0_f64.powf((lufs - LUFS_OFFSET) / 10.0);

        assert!(integrated_loudness(&[energy(-100.0), energy(-75.0), energy(-70.0)]).is_none());
        assert!(integrated_loudness(&[0.0, -1.0, f64::NAN, f64::INFINITY]).is_none());

        // Absolute gate excludes -72 LUFS blocks before computing the relative gate.
        let abs_gated =
            integrated_loudness(&[energy(-72.0), energy(-72.0), energy(-72.0), energy(-20.0)])
                .unwrap();
        assert!((abs_gated - (-20.0)).abs() < 1e-9, "got {abs_gated}");

        // Relative gate excludes -35 LUFS blocks when the ungated mean is ~-22.88 LUFS (gate ~-32.88).
        let rel_gated =
            integrated_loudness(&[energy(-20.0), energy(-20.0), energy(-35.0), energy(-35.0)])
                .unwrap();
        assert!((rel_gated - (-20.0)).abs() < 1e-9, "got {rel_gated}");

        // Relative gate keeps -28 LUFS block when ungated mean is ~-21.03 LUFS (gate ~-31.03).
        let kept_all = [energy(-20.0), energy(-20.0), energy(-20.0), energy(-28.0)];
        let expected_kept = energy_to_lufs(kept_all.iter().sum::<f64>() / kept_all.len() as f64);
        let got_kept = integrated_loudness(&kept_all).unwrap();
        assert!(
            (got_kept - expected_kept).abs() < 1e-9,
            "got {got_kept}, expected {expected_kept}"
        );

        // Histogram spill path matches exact gating within 0.01 LU bin resolution.
        let pattern = [energy(-20.0), energy(-35.0), energy(-26.0), energy(-72.0)];
        let mut acc = LoudnessAccumulator::new();
        let mut hist = LoudnessHistogram::new();
        for i in 0..(MAX_EXACT_BLOCKS + 100) {
            let e = pattern[i % pattern.len()];
            acc.push(e);
            hist.push(e);
        }
        let acc_lufs = acc.integrated_loudness().unwrap();
        let hist_lufs = hist.integrated_loudness().unwrap();
        let exact_lufs = integrated_loudness(&pattern).unwrap();
        assert!(
            (acc_lufs - exact_lufs).abs() < 0.01,
            "acc={acc_lufs} exact={exact_lufs}"
        );
        assert!(
            (hist_lufs - exact_lufs).abs() < 0.01,
            "hist={hist_lufs} exact={exact_lufs}"
        );
    }

    #[test]
    fn music_like_multitone_tracks_rms_without_k_weight_attenuation() {
        let rate = 48_000u32;
        let frames = (rate * 2) as usize;
        let freqs = [100.0, 440.0, 1000.0, 3000.0];
        let amp = 10.0_f64.powf(-24.0 / 20.0) / (freqs.len() as f64 / 2.0).sqrt();
        let samples: Vec<i16> = (0..frames)
            .map(|i| {
                let t = i as f64 / rate as f64;
                let s: f64 = freqs
                    .iter()
                    .map(|&f| amp * (2.0 * std::f64::consts::PI * f * t).sin())
                    .sum();
                (s * 32768.0).round().clamp(-32768.0, 32767.0) as i16
            })
            .collect();
        let v = analyze(&wav(1, &samples)).unwrap();
        let rms_db = v["rmsDb"].as_f64().unwrap();
        let lufs = v["integratedLoudnessLufs"].as_f64().unwrap();
        assert!(
            (rms_db - (-24.0)).abs() < 0.1,
            "expected -24 dBFS RMS, got {rms_db}"
        );
        assert!(
            lufs > -25.0 && lufs < -22.0,
            "expected music-like -24 dBFS RMS signal near -23.6 LUFS, got {lufs}"
        );
    }

    #[test]
    fn rejects_unsupported_sample_rates_and_handles_non_divisible_rate() {
        assert!(analyze(&wav_with_rate(1, 0, &[0, 0])).is_err());
        assert!(analyze(&wav_with_rate(1, 3_999, &[0, 0])).is_err());
        assert!(analyze(&wav_with_rate(1, 100_000_000, &[0, 0])).is_err());

        let rate = 11_025u32;
        let amp = 2.0_f64.sqrt() * 10.0_f64.powf(-20.0 / 20.0);
        let samples: Vec<i16> = (0..rate as usize)
            .map(|i| {
                let s = amp * (2.0 * std::f64::consts::PI * 997.0 * i as f64 / rate as f64).sin();
                (s * 32768.0).round() as i16
            })
            .collect();
        let v = analyze(&wav_with_rate(1, rate, &samples)).unwrap();
        let lufs = v["integratedLoudnessLufs"].as_f64().unwrap();
        assert!((lufs - (-20.0)).abs() < 0.5, "got {lufs} at {rate} Hz");
    }

    #[test]
    fn neumaier_sum_avoids_cancellation_drift() {
        let mut s = NeumaierSum::default();
        for x in [1e16, 1.0, 1.0, -1e16] {
            s.add(x);
        }
        assert_eq!(s.total(), 2.0);
    }

    fn sequential_and_parallel(b: &[u8]) -> (Value, Value) {
        let p = std::env::temp_dir().join(format!(
            "hemiola-analyze-pair-{}-{}.wav",
            std::process::id(),
            C.fetch_add(1, Ordering::Relaxed)
        ));
        let mut f = File::create(&p).unwrap();
        f.write_all(b).unwrap();
        drop(f);
        let seq = analyze_wav_impl(&p, false).unwrap();
        let par = analyze_wav_impl(&p, true).unwrap();
        let _ = std::fs::remove_file(&p);
        // Compare both structured values and serialized JSON for bit-exact parity.
        assert_eq!(seq, par);
        assert_eq!(
            serde_json::to_vec(&seq).unwrap(),
            serde_json::to_vec(&par).unwrap()
        );
        (seq, par)
    }

    #[test]
    fn parallel_stereo_matches_sequential_bit_exact() {
        // Silence above threshold and spanning more than one full chunk.
        let silence_frames = STEREO_CHUNK_FRAMES + 4_321;
        let silence = vec![0i16; silence_frames * 2];
        let (silence_seq, _) = sequential_and_parallel(&wav_with_rate(2, 48_000, &silence));
        assert!(silence_seq["rmsDb"].is_null());
        assert!(silence_seq["integratedLoudnessLufs"].is_null());
        assert_eq!(silence_seq["truePeak"], 0.0);

        // Clipping (both rails) above threshold.
        let clip_frames = 50_000usize;
        let mut clipping = Vec::with_capacity(clip_frames * 2);
        for i in 0..clip_frames {
            let v = ((i * 7919 % 65_535) as i32 - 32_768) as i16;
            let l = if i % 113 == 0 {
                i16::MAX
            } else if i % 227 == 0 {
                i16::MIN
            } else {
                v
            };
            let r = if i % 131 == 0 {
                i16::MAX
            } else if i % 251 == 0 {
                i16::MIN
            } else {
                v.wrapping_neg()
            };
            clipping.push(l);
            clipping.push(r);
        }
        let (clip_seq, _) = sequential_and_parallel(&wav_with_rate(2, 48_000, &clipping));
        assert!(clip_seq["clippedSamples"].as_u64().unwrap() > 0);

        // Pure stereo phase inversion (right = -left).
        let inv_frames = 50_001usize;
        let mut inverted = Vec::with_capacity(inv_frames * 2);
        for i in 0..inv_frames {
            let s = (2.0 * std::f64::consts::PI * 440.0 * i as f64 / 48_000.0).sin();
            let l = (s * 20_000.0).round() as i16;
            inverted.push(l);
            inverted.push(l.wrapping_neg());
        }
        let (inv_seq, _) = sequential_and_parallel(&wav_with_rate(2, 48_000, &inverted));
        assert!(inv_seq["stereoCorrelation"].as_f64().unwrap() < 0.0);

        // Non-multiple chunk length with mixed content and a non-divisible block rate.
        let rate = 11_025u32;
        let frames = STEREO_CHUNK_FRAMES + 12_345;
        let mut mixed = Vec::with_capacity(frames * 2);
        let mut state = 0x1234_5678u32;
        for i in 0..frames {
            state = state.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            let noise = ((state >> 16) as i16) as f64 / 32768.0;
            let sine = (2.0 * std::f64::consts::PI * 997.0 * i as f64 / rate as f64).sin();
            let l = if i % 997 == 0 {
                32767
            } else if i % 1499 == 0 {
                i16::MIN
            } else {
                ((sine * 0.7 + noise * 0.1) * 32768.0) as i16
            };
            let r = if i % 1009 == 0 {
                32767
            } else if i % 1999 == 0 {
                i16::MIN
            } else {
                ((sine * 0.5 - noise * 0.08) * 32768.0) as i16
            };
            mixed.push(l);
            mixed.push(r);
        }
        let (mixed_seq, _) = sequential_and_parallel(&wav_with_rate(2, rate, &mixed));
        assert!(!mixed_seq["integratedLoudnessLufs"].is_null());
    }
}

use std::f64::consts::PI;
use std::fs;
use std::path::Path;

use super::metrics::sha256_bytes;

pub const SAMPLE_RATE: u32 = 48_000;

pub struct WavMeta {
    pub wav_bytes: usize,
    pub channels: u16,
    pub sample_rate: u32,
    #[allow(dead_code)]
    pub bits_per_sample: u16,
    pub frames: u64,
    pub pcm_sha256: String,
}

fn write_mono_pcm16_wav(file_path: &Path, samples: &[f32], sr: u32) -> Result<(), String> {
    let data_bytes = samples
        .len()
        .checked_mul(2)
        .and_then(|n| u32::try_from(n).ok())
        .ok_or_else(|| "WAV payload exceeds u32".to_string())?;
    let mut buf = Vec::with_capacity(44 + data_bytes as usize);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&(36u32 + data_bytes).to_le_bytes());
    buf.extend_from_slice(b"WAVEfmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes()); // PCM
    buf.extend_from_slice(&1u16.to_le_bytes()); // mono
    buf.extend_from_slice(&sr.to_le_bytes());
    buf.extend_from_slice(&(sr * 2).to_le_bytes());
    buf.extend_from_slice(&2u16.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&data_bytes.to_le_bytes());
    for &sample in samples {
        let clamped = (sample as f64).clamp(-1.0, 1.0);
        // Match JS Math.round(s * 32767).
        let q = (clamped * 32767.0 + 0.5).floor() as i16;
        buf.extend_from_slice(&q.to_le_bytes());
    }
    fs::write(file_path, buf).map_err(|e| format!("write {}: {e}", file_path.display()))
}

// Deterministic synthetic PCM16 WAV fixtures (no external or private recordings).
pub fn generate_synthetic_samples(sample_root: &Path) -> Result<(), String> {
    fs::create_dir_all(sample_root)
        .map_err(|e| format!("create {}: {e}", sample_root.display()))?;

    let n_tone = SAMPLE_RATE as usize; // 1.0 s
    let make_tone = |freq: f64, phase_offset: f64, decay_rate: f64| -> Vec<f32> {
        let mut out = Vec::with_capacity(n_tone);
        for i in 0..n_tone {
            let t = i as f64 / SAMPLE_RATE as f64;
            let attack = (t / 0.008).min(1.0);
            let env = attack * (-t * decay_rate).exp();
            let w = 2.0 * PI * freq * t + phase_offset;
            let sig = 0.55 * w.sin()
                + 0.25 * (2.0 * w).sin()
                + 0.12 * (3.0 * w).sin()
                + 0.06 * (4.0 * w).sin();
            out.push((sig * env) as f32);
        }
        out
    };

    write_mono_pcm16_wav(
        &sample_root.join("tone_low.wav"),
        &make_tone(220.0, 0.0, 2.5),
        SAMPLE_RATE,
    )?;
    write_mono_pcm16_wav(
        &sample_root.join("tone_high.wav"),
        &make_tone(440.0, 0.0, 3.0),
        SAMPLE_RATE,
    )?;
    write_mono_pcm16_wav(
        &sample_root.join("tone_alt.wav"),
        &make_tone(440.0, 0.9, 3.4),
        SAMPLE_RATE,
    )?;

    // Synthetic decaying noise impulse response (0.25 s = 12,000 frames @ 48 kHz).
    let mut seed: u32 = 0x1357_9bdf;
    let mut next_rand = || -> f64 {
        seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
        (seed as f64 / u32::MAX as f64) * 2.0 - 1.0
    };
    let n_ir = (SAMPLE_RATE as f64 * 0.25).floor() as usize;
    let mut ir = Vec::with_capacity(n_ir);
    let mut lp = 0.0_f64;
    for i in 0..n_ir {
        let t = i as f64 / SAMPLE_RATE as f64;
        let env = if i == 0 { 1.0 } else { (-t * 16.0).exp() };
        lp = 0.72 * lp + 0.28 * next_rand();
        let val = if i == 0 { 0.65 } else { lp * env * 0.5 };
        ir.push(val as f32);
    }
    write_mono_pcm16_wav(&sample_root.join("ir_short.wav"), &ir, SAMPLE_RATE)?;
    Ok(())
}

// Parse WAV PCM16 header and return checksum of raw PCM payload plus metadata.
pub fn inspect_wav(wav_path: &Path) -> Result<WavMeta, String> {
    let buf = fs::read(wav_path).map_err(|e| format!("read {}: {e}", wav_path.display()))?;
    if buf.len() < 44 {
        return Err(format!(
            "WAV too short: {} ({} bytes)",
            wav_path.display(),
            buf.len()
        ));
    }
    if &buf[0..4] != b"RIFF" || &buf[8..12] != b"WAVE" {
        return Err(format!("Invalid WAV header: {}", wav_path.display()));
    }
    let channels = u16::from_le_bytes([buf[22], buf[23]]);
    let sample_rate = u32::from_le_bytes([buf[24], buf[25], buf[26], buf[27]]);
    let bits_per_sample = u16::from_le_bytes([buf[34], buf[35]]);
    let data_id = &buf[36..40];
    let data_bytes = u32::from_le_bytes([buf[40], buf[41], buf[42], buf[43]]);
    if data_id != b"data" || 44 + data_bytes as usize != buf.len() {
        return Err(format!(
            "Unexpected WAV chunk layout in {}",
            wav_path.display()
        ));
    }
    let frame_bytes = channels as u64 * (bits_per_sample as u64 / 8);
    if frame_bytes == 0 || (data_bytes as u64) % frame_bytes != 0 {
        return Err(format!(
            "Invalid WAV frame layout in {} (channels={channels}, bits={bits_per_sample}, dataBytes={data_bytes})",
            wav_path.display()
        ));
    }
    let pcm_sha256 = sha256_bytes(&buf[44..])?;
    Ok(WavMeta {
        wav_bytes: buf.len(),
        channels,
        sample_rate,
        bits_per_sample,
        frames: data_bytes as u64 / frame_bytes,
        pcm_sha256,
    })
}

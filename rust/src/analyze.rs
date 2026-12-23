//! PCM16 WAV analysis (parity with `hem analyze`).
use serde_json::{Value, json};
use std::fs;
use std::path::Path;

struct WavPcm16 {
    channels: u16,
    rate: u32,
    frames: usize,
    samples: Vec<f32>,
    peak: f64,
    sum_sq: f64,
    silent: usize,
}

fn read_u16_le(b: &[u8], off: usize) -> Option<u16> {
    let bytes: [u8; 2] = b.get(off..off + 2)?.try_into().ok()?;
    Some(u16::from_le_bytes(bytes))
}

fn read_u32_le(b: &[u8], off: usize) -> Option<u32> {
    let bytes: [u8; 4] = b.get(off..off + 4)?.try_into().ok()?;
    Some(u32::from_le_bytes(bytes))
}

fn parse_wav(bytes: &[u8]) -> Result<WavPcm16, String> {
    if bytes.len() < 12 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err("not a WAV file".into());
    }
    let mut pos = 12usize;
    let mut fmt: Option<(u16, u16, u32, u16)> = None;
    let mut data: Option<&[u8]> = None;
    while pos + 8 <= bytes.len() {
        let id = &bytes[pos..pos + 4];
        let size = read_u32_le(bytes, pos + 4).ok_or("truncated WAV chunk header")? as usize;
        let body = pos + 8;
        if id == b"fmt " {
            if body.checked_add(16).map_or(true, |end| end > bytes.len()) {
                return Err("truncated WAV fmt chunk".into());
            }
            let format = read_u16_le(bytes, body).ok_or("truncated WAV fmt chunk")?;
            let channels = read_u16_le(bytes, body + 2).ok_or("truncated WAV fmt chunk")?;
            let rate = read_u32_le(bytes, body + 4).ok_or("truncated WAV fmt chunk")?;
            let bits = read_u16_le(bytes, body + 14).ok_or("truncated WAV fmt chunk")?;
            fmt = Some((format, channels, rate, bits));
        }
        if id == b"data" {
            // Match Node's subarray: clamp to the available file bytes.
            let end = body.saturating_add(size).min(bytes.len());
            data = Some(&bytes[body.min(bytes.len())..end]);
            break;
        }
        let step = size.saturating_add(size % 2);
        let next = body.saturating_add(step);
        if next <= pos {
            break;
        }
        pos = next;
    }
    let (format, channels, rate, bits) = fmt.ok_or("WAV missing fmt/data")?;
    let data = data.ok_or("WAV missing fmt/data")?;
    if format != 1 || bits != 16 {
        return Err("only PCM16 WAV supported".into());
    }
    if channels == 0 {
        return Err("invalid WAV channels".into());
    }
    if rate == 0 {
        return Err("invalid WAV sample rate".into());
    }
    let n = data.len() / 2;
    let mut samples = Vec::with_capacity(n);
    let mut peak = 0.0f64;
    let mut sum_sq = 0.0f64;
    let mut silent = 0usize;
    for i in 0..n {
        let off = i * 2;
        let raw = i16::from_le_bytes([data[off], data[off + 1]]);
        let v = raw as f32 / 32768.0;
        samples.push(v);
        let a = (v as f64).abs();
        if a > peak {
            peak = a;
        }
        sum_sq += (v as f64) * (v as f64);
        if (v as f64).abs() < 0.001 {
            silent += 1;
        }
    }
    let frames = n / channels as usize;
    Ok(WavPcm16 {
        channels,
        rate,
        frames,
        samples,
        peak,
        sum_sq,
        silent,
    })
}

fn round_to(value: f64, digits: i32) -> f64 {
    let factor = 10f64.powi(digits);
    (value * factor).round() / factor
}

pub fn analyze_wav(path: &Path) -> Result<Value, String> {
    let bytes = fs::read(path).map_err(|e| format!("cannot read {}: {e}", path.display()))?;
    let wav = parse_wav(&bytes)?;
    let n = wav.samples.len();
    let duration_sec = round_to(wav.frames as f64 / wav.rate as f64, 3);
    let peak = round_to(wav.peak, 4);
    let rms = round_to((wav.sum_sq / n.max(1) as f64).sqrt(), 4);
    let peak_db = if wav.peak > 0.0 {
        Some(round_to(20.0 * wav.peak.log10(), 2))
    } else {
        None
    };
    let rms_db = if wav.sum_sq > 0.0 {
        Some(round_to(10.0 * (wav.sum_sq / n.max(1) as f64).log10(), 2))
    } else {
        None
    };
    let silent_pct = round_to((wav.silent as f64 / n.max(1) as f64) * 100.0, 1);
    let file = fs::canonicalize(path)
        .map(|p| p.display().to_string())
        .unwrap_or_else(|_| path.display().to_string());
    Ok(json!({
        "file": file,
        "channels": wav.channels,
        "sampleRate": wav.rate,
        "frames": wav.frames,
        "durationSec": duration_sec,
        "peak": peak,
        "peakDb": peak_db,
        "rms": rms,
        "rmsDb": rms_db,
        "silentPct": silent_pct,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    static COUNTER: AtomicU64 = AtomicU64::new(0);

    fn temp_path(tag: &str) -> PathBuf {
        let n = COUNTER.fetch_add(1, Ordering::Relaxed);
        std::env::temp_dir().join(format!(
            "hemiola-analyze-test-{}-{}-{}.wav",
            std::process::id(),
            n,
            tag
        ))
    }

    fn build_wav(format: u16, channels: u16, rate: u32, bits: u16, samples: &[i16]) -> Vec<u8> {
        let data_len = samples.len() * 2;
        let mut b = Vec::with_capacity(44 + data_len);
        b.extend_from_slice(b"RIFF");
        b.extend_from_slice(&((36 + data_len) as u32).to_le_bytes());
        b.extend_from_slice(b"WAVE");
        b.extend_from_slice(b"fmt ");
        b.extend_from_slice(&16u32.to_le_bytes());
        b.extend_from_slice(&format.to_le_bytes());
        b.extend_from_slice(&channels.to_le_bytes());
        b.extend_from_slice(&rate.to_le_bytes());
        b.extend_from_slice(&(rate * channels as u32 * 2).to_le_bytes());
        b.extend_from_slice(&(channels * 2).to_le_bytes());
        b.extend_from_slice(&bits.to_le_bytes());
        b.extend_from_slice(b"data");
        b.extend_from_slice(&(data_len as u32).to_le_bytes());
        for s in samples {
            b.extend_from_slice(&s.to_le_bytes());
        }
        b
    }

    fn analyze_bytes(tag: &str, bytes: &[u8]) -> Result<Value, String> {
        let p = temp_path(tag);
        fs::write(&p, bytes).unwrap();
        let result = analyze_wav(&p);
        let _ = fs::remove_file(&p);
        result
    }

    #[test]
    fn mono_stats_match_node() {
        let wav = build_wav(1, 1, 48000, 16, &[0, 16384, -16384, 0]);
        let v = analyze_bytes("mono", &wav).unwrap();
        assert_eq!(v["channels"], 1);
        assert_eq!(v["sampleRate"], 48000);
        assert_eq!(v["frames"], 4);
        assert_eq!(v["durationSec"], 0.0);
        assert_eq!(v["peak"], 0.5);
        assert_eq!(v["peakDb"], -6.02);
        assert_eq!(v["rms"], 0.3536);
        assert_eq!(v["rmsDb"], -9.03);
        assert_eq!(v["silentPct"], 50.0);
    }

    #[test]
    fn stereo_interleaved_frames() {
        // 2 stereo frames: L=32767, R=-32768, L=0, R=0
        let wav = build_wav(1, 2, 44100, 16, &[32767, -32768, 0, 0]);
        let v = analyze_bytes("stereo", &wav).unwrap();
        assert_eq!(v["channels"], 2);
        assert_eq!(v["sampleRate"], 44100);
        assert_eq!(v["frames"], 2);
        // duration = 2/44100 = 0.000045 -> rounds to 0.0
        assert_eq!(v["durationSec"], 0.0);
        // peak = 32768/32768 = 1.0
        assert_eq!(v["peak"], 1.0);
        assert_eq!(v["peakDb"], 0.0);
        assert_eq!(v["silentPct"], 50.0);
    }

    #[test]
    fn silence_has_null_db_and_full_silent_pct() {
        let wav = build_wav(1, 1, 8000, 16, &[0, 0, 0, 0]);
        let v = analyze_bytes("silence", &wav).unwrap();
        assert_eq!(v["peak"], 0.0);
        assert!(v["peakDb"].is_null());
        assert_eq!(v["rms"], 0.0);
        assert!(v["rmsDb"].is_null());
        assert_eq!(v["silentPct"], 100.0);
    }

    #[test]
    fn duration_rounding_three_decimals() {
        // 24000 frames at 48000 Hz = 0.5 sec
        let samples = vec![100i16; 24000];
        let wav = build_wav(1, 1, 48000, 16, &samples);
        let v = analyze_bytes("duration", &wav).unwrap();
        assert_eq!(v["durationSec"], 0.5);
        assert_eq!(v["frames"], 24000);
    }

    #[test]
    fn rejects_non_wav() {
        let err = analyze_bytes("notwav", b"hello world, not a wav file").unwrap_err();
        assert_eq!(err, "not a WAV file");
        let err = analyze_bytes("short", b"RIFF").unwrap_err();
        assert_eq!(err, "not a WAV file");
    }

    #[test]
    fn rejects_missing_chunks() {
        // RIFF/WAVE header only, no fmt/data
        let mut b = Vec::new();
        b.extend_from_slice(b"RIFF");
        b.extend_from_slice(&4u32.to_le_bytes());
        b.extend_from_slice(b"WAVE");
        let err = analyze_bytes("nochunks", &b).unwrap_err();
        assert_eq!(err, "WAV missing fmt/data");

        // fmt only, no data
        let mut only_fmt = build_wav(1, 1, 48000, 16, &[100]);
        only_fmt.truncate(12 + 8 + 16);
        let err = analyze_bytes("nodata", &only_fmt).unwrap_err();
        assert_eq!(err, "WAV missing fmt/data");
    }

    #[test]
    fn rejects_non_pcm16() {
        let eight_bit = build_wav(1, 1, 48000, 8, &[1, 2]);
        let err = analyze_bytes("8bit", &eight_bit).unwrap_err();
        assert_eq!(err, "only PCM16 WAV supported");

        let float = build_wav(3, 1, 48000, 16, &[1, 2]);
        let err = analyze_bytes("float", &float).unwrap_err();
        assert_eq!(err, "only PCM16 WAV supported");
    }

    #[test]
    fn handles_extra_chunks_and_odd_padding() {
        // Minimal fmt + odd-sized JUNK chunk (with pad byte) + data.
        let samples: &[i16] = &[8192];
        let data_len = samples.len() * 2;
        let mut b = Vec::new();
        b.extend_from_slice(b"RIFF");
        b.extend_from_slice(&(100u32).to_le_bytes());
        b.extend_from_slice(b"WAVE");
        b.extend_from_slice(b"fmt ");
        b.extend_from_slice(&16u32.to_le_bytes());
        b.extend_from_slice(&1u16.to_le_bytes());
        b.extend_from_slice(&1u16.to_le_bytes());
        b.extend_from_slice(&48000u32.to_le_bytes());
        b.extend_from_slice(&(96000u32).to_le_bytes());
        b.extend_from_slice(&2u16.to_le_bytes());
        b.extend_from_slice(&16u16.to_le_bytes());
        b.extend_from_slice(b"JUNK");
        b.extend_from_slice(&3u32.to_le_bytes());
        b.extend_from_slice(&[0u8; 3]);
        b.push(0); // pad byte for odd chunk size
        b.extend_from_slice(b"data");
        b.extend_from_slice(&(data_len as u32).to_le_bytes());
        for s in samples {
            b.extend_from_slice(&s.to_le_bytes());
        }
        let v = analyze_bytes("junk", &b).unwrap();
        assert_eq!(v["frames"], 1);
        assert_eq!(v["peak"], 0.25);
    }

    #[test]
    fn missing_file_is_clear_error() {
        let p = temp_path("does-not-exist");
        let err = analyze_wav(&p).unwrap_err();
        assert!(err.starts_with("cannot read "), "unexpected error: {err}");
    }
}

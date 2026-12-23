//! Native Blood engine bridge (links libhem_engine from build.rs).
use serde_json::Value;
use std::fs;
use std::path::Path;
use std::time::Instant;

pub const ENGINE_SR: u32 = 48000;

unsafe extern "C" {
    fn render_events(events: *const u8, events_len: usize, out: *mut f32, out_len: usize, sample_rate: u32) -> u32;
}

pub struct Rendered {
    pub pcm: Vec<f32>,
    pub frames: usize,
    pub sr: u32,
    pub peak: f32,
    pub rms: f32,
    pub peak_db: Option<f64>,
    pub rms_db: Option<f64>,
    pub silent_pct: f64,
    pub render_ms: f64,
}

pub fn song_f64(song: &Value, key: &str) -> Result<f64, String> {
    song.get(key).and_then(Value::as_f64).filter(|v| v.is_finite())
        .ok_or_else(|| format!("song.{key} must be a finite number"))
}

pub fn pack_events(song: &Value, sr: u32) -> Result<Vec<u8>, String> {
    let events = song.get("events").and_then(Value::as_array)
        .ok_or_else(|| "song.events must be an array".to_string())?;
    let num = |ev: &Value, key: &str, def: f64| ev.get(key).and_then(Value::as_f64).filter(|v| v.is_finite()).unwrap_or(def);
    let clamp = |v: f64, lo: f64, hi: f64| v.max(lo).min(hi) as f32;
    let mut packed = Vec::with_capacity(events.len() * 64);
    for ev in events {
        let start = ev.get("start").and_then(Value::as_f64).unwrap_or(0.0);
        let dur = ev.get("dur").and_then(Value::as_f64).unwrap_or(0.0);
        let freq = ev.get("freq").and_then(Value::as_f64).unwrap_or(0.0) as f32;
        let gain = ev.get("gain").and_then(Value::as_f64).unwrap_or(0.0) as f32;
        let timbre = (ev.get("timbre").and_then(Value::as_i64).unwrap_or(0) as u32) & 3;
        let start_frame = (start.max(0.0) * sr as f64).round() as u32;
        let length_frames = ((dur.max(0.0) * sr as f64).round().max(1.0)) as u32;
        packed.extend_from_slice(&start_frame.to_le_bytes());
        packed.extend_from_slice(&length_frames.to_le_bytes());
        packed.extend_from_slice(&freq.to_le_bytes());
        packed.extend_from_slice(&gain.to_le_bytes());
        packed.extend_from_slice(&timbre.to_le_bytes());
        packed.extend_from_slice(&0f32.to_le_bytes());
        packed.extend_from_slice(&clamp(num(ev, "attack", 0.0), 0.0, 5.0).to_le_bytes());
        packed.extend_from_slice(&clamp(num(ev, "decay", 0.62), 0.01, 5.0).to_le_bytes());
        packed.extend_from_slice(&clamp(num(ev, "sustain", 0.42), 0.0, 1.0).to_le_bytes());
        packed.extend_from_slice(&clamp(num(ev, "release", 0.35), 0.01, 5.0).to_le_bytes());
        packed.extend_from_slice(&clamp(num(ev, "cutoff", 0.0), 0.0, 20000.0).to_le_bytes());
        packed.extend_from_slice(&clamp(num(ev, "delay", 0.0), 0.0, 2.0).to_le_bytes());
        packed.extend_from_slice(&clamp(num(ev, "delayFeedback", 0.35), 0.0, 0.9).to_le_bytes());
        packed.extend_from_slice(&clamp(num(ev, "delayMix", 0.3), 0.0, 1.0).to_le_bytes());
        packed.extend_from_slice(&0f32.to_le_bytes());
        packed.extend_from_slice(&0f32.to_le_bytes());
    }
    Ok(packed)
}

pub fn render_song(song: &Value) -> Result<Rendered, String> {
    let duration = song_f64(song, "durationSec")?;
    if !(duration > 0.0) {
        return Err("song.durationSec must be > 0".into());
    }
    let sr = ENGINE_SR;
    let frames = ((duration * sr as f64).round() as usize).max(1);
    let packed = pack_events(song, sr)?;
    let mut pcm = vec![0f32; frames];
    let t0 = Instant::now();
    let rc = unsafe { render_events(packed.as_ptr(), packed.len(), pcm.as_mut_ptr(), pcm.len(), sr) };
    if rc != 0 {
        return Err(format!("render_events returned {rc}"));
    }
    let render_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let mut peak = 0f32;
    let mut sum_sq = 0f64;
    let mut silent = 0usize;
    for &v in &pcm {
        let a = v.abs();
        if a > peak { peak = a; }
        sum_sq += (v as f64) * (v as f64);
        if a < 0.001 { silent += 1; }
    }
    let rms = (sum_sq / pcm.len() as f64).sqrt();
    Ok(Rendered {
        frames,
        sr,
        peak,
        rms: rms as f32,
        peak_db: if peak > 0.0 { Some(20.0 * (peak as f64).log10()) } else { None },
        rms_db: if sum_sq > 0.0 { Some(10.0 * (sum_sq / pcm.len() as f64).log10()) } else { None },
        silent_pct: (silent as f64 / pcm.len() as f64) * 100.0,
        render_ms,
        pcm,
    })
}

pub fn write_wav(path: &Path, samples: &[f32], sr: u32) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create dir {}: {e}", parent.display()))?;
    }
    let data_len = samples.len() * 2;
    let mut buf = Vec::with_capacity(44 + data_len);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&((36 + data_len) as u32).to_le_bytes());
    buf.extend_from_slice(b"WAVE");
    buf.extend_from_slice(b"fmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes());
    buf.extend_from_slice(&sr.to_le_bytes());
    buf.extend_from_slice(&(sr * 2).to_le_bytes());
    buf.extend_from_slice(&2u16.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&(data_len as u32).to_le_bytes());
    for &v in samples {
        let s = (v.clamp(-1.0, 1.0) * 32767.0).round() as i16;
        buf.extend_from_slice(&s.to_le_bytes());
    }
    fs::write(path, buf).map_err(|e| format!("write {}: {e}", path.display()))
}

pub fn round4(v: f32) -> f64 { ((v as f64) * 10000.0).round() / 10000.0 }
pub fn round2(v: f64) -> f64 { (v * 100.0).round() / 100.0 }

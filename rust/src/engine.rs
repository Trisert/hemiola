//! Native Blood engine bridge (links libhem_engine from build.rs).
use rayon::prelude::*;
use serde_json::Value;
use std::fs;
use std::io::{BufWriter, Write};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicU64, Ordering};
use std::path::Path;
use std::time::Instant;

pub const ENGINE_SR: u32 = 48000;
pub(crate) const MAX_PREMASTER_SAMPLES: usize = 16_777_216;
/// Maximum aggregate stereo f32 PCM samples held in memory by `render_stems` (~512 MiB).
pub const MAX_STEMS_PCM_SAMPLES: usize = 128_000_000;

const MAX_FRAMES: usize = 43_200_000;
const MAX_EVENTS: usize = 65_536;

unsafe extern "C" {
    fn render_staged(buf:*const u8,len:usize,out:*mut f32,samples:usize,sr:u32,stem:i32,mode:u32)->u32;
    fn blood_thread_enter() -> i32;
    fn blood_thread_leave();
    fn blood_last_trap_code() -> i32;
    #[link_name = "render_project"]
    fn render_project_ffi(buf: *const u8, len: usize, out: *mut f32, samples: usize, sr: u32, stem: i32) -> u32;
    fn render_events(events: *const u8, events_len: usize, out: *mut f32, out_len: usize, sample_rate: u32) -> u32;
}

pub struct Rendered {
    pub channels: u16,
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
    if events.len() > MAX_EVENTS {
        return Err(format!("song exceeds {MAX_EVENTS} events"));
    }
    let num = |ev: &Value, key: &str, def: f64| ev.get(key).and_then(Value::as_f64).filter(|v| v.is_finite()).unwrap_or(def);
    let clamp = |v: f64, lo: f64, hi: f64| v.max(lo).min(hi) as f32;
    let mut packed = Vec::with_capacity(events.len() * 64);
    for ev in events {
        let start = ev.get("start").and_then(Value::as_f64).unwrap_or(0.0);
        let dur = ev.get("dur").and_then(Value::as_f64).unwrap_or(0.0);
        let freq = ev.get("freq").and_then(Value::as_f64).unwrap_or(0.0) as f32;
        let gain = ev.get("gain").and_then(Value::as_f64).unwrap_or(0.0) as f32;
        let timbre = (ev.get("timbre").and_then(Value::as_i64).unwrap_or(0) as u32) & 3;
        if !freq.is_finite() || !gain.is_finite() || !start.is_finite() || !dur.is_finite() {
            return Err("non-finite or out-of-range event".into());
        }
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
    render_buffer(&packed, frames, None)
}

/// Only validated projects go through the stereo ABI. The original mono ABI
/// remains available for legacy scripts and diagnostics.
pub fn render_project(ir: &Value, stem: i32) -> Result<Rendered, String> {
    let packed = crate::render_plan::pack_project(ir)?;
    render_packed(&packed, stem)
}

pub fn render_packed(bytes: &[u8], stem: i32) -> Result<Rendered, String> {
    render_cached(bytes,stem,None)
}

/// Shared bounded worker pool. Every worker registers with the Blood runtime
/// so native engine calls made from pool tasks enter a valid thread context.
/// Returns `None` if the OS refuses thread creation so callers can fall back
/// to sequential execution without panicking.
pub(crate) fn worker_pool() -> Option<&'static rayon::ThreadPool> {
    static POOL: OnceLock<Option<rayon::ThreadPool>> = OnceLock::new();
    POOL.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(
                std::thread::available_parallelism()
                    .map_or(1, usize::from)
                    .min(16),
            )
            .thread_name(|i| format!("hem-worker-{i}"))
            .start_handler(|_| {
                // SAFETY: Blood runtime thread hook; failure only leaves the
                // worker on the runtime's fallback path.
                unsafe {
                    let _ = blood_thread_enter();
                }
            })
            .exit_handler(|_| {
                // SAFETY: balanced after a start handler on the same worker.
                unsafe { blood_thread_leave(); }
            })
            .build()
            .ok()
    })
    .as_ref()
}

pub(crate) fn join_pair<A: Send, B: Send>(
    a: impl FnOnce() -> A + Send,
    b: impl FnOnce() -> B + Send,
) -> (A, B) {
    match worker_pool() {
        Some(pool) => pool.join(a, b),
        None => (a(), b()),
    }
}

fn parse_hmp2_header(bytes: &[u8]) -> Result<(usize, u16), String> {
    let header = bytes.get(..32).ok_or("truncated HMP2 header")?;
    if &header[..4] != b"HMP2" || bytes.len() > 272_000_000 {
        return Err("invalid HMP2 buffer".into());
    }
    let frames = u32::from_le_bytes(header[12..16].try_into().unwrap()) as usize;
    let count = u16::from_le_bytes(header[20..22].try_into().unwrap());
    Ok((frames, count))
}

/// Render several stems (and the master mix with -1) in parallel through
/// `worker_pool`, preserving input order, deterministic error reporting and an
/// aggregate PCM memory cap.
pub fn render_stems(bytes: &[u8], stems: &[i32]) -> Result<Vec<Rendered>, String> {
    if stems.is_empty() {
        return Ok(Vec::new());
    }
    let (frames, count) = parse_hmp2_header(bytes)?;
    for &stem in stems {
        if !(1..=256).contains(&count) || !(-1..i32::from(count)).contains(&stem) {
            return Err(format!("invalid channel count or stem {stem} for {count} channels"));
        }
    }
    if !(1..=MAX_FRAMES).contains(&frames) {
        return Err(format!("render requires 1..={MAX_FRAMES} frames (15 minutes at 48 kHz)"));
    }
    let total_samples = stems
        .len()
        .checked_mul(frames)
        .and_then(|n| n.checked_mul(2))
        .ok_or_else(|| format!("render_stems exceeds {MAX_STEMS_PCM_SAMPLES} stereo f32 samples"))?;
    if total_samples > MAX_STEMS_PCM_SAMPLES {
        return Err(format!(
            "render_stems requires {total_samples} stereo f32 samples (limit {MAX_STEMS_PCM_SAMPLES})"
        ));
    }
    if stems.len() == 1 {
        return Ok(vec![render_packed(bytes, stems[0])?]);
    }
    match worker_pool() {
        Some(pool) => pool.install(|| {
            stems
                .par_iter()
                .map(|&s| render_packed(bytes, s))
                .collect()
        }),
        None => stems.iter().map(|&s| render_packed(bytes, s)).collect(),
    }
}

#[derive(Default)]
pub(crate) struct Premaster {
    key: Option<blake3::Hash>,
    pcm: Vec<f32>,
    pub reused: bool,
}

pub(crate) fn render_cached(bytes:&[u8],stem:i32,cache:Option<&mut Premaster>)->Result<Rendered,String>{
    let (frames, count) = parse_hmp2_header(bytes)?;
    if !(1..=256).contains(&count) || !(-1..i32::from(count)).contains(&stem) {
        return Err(format!("invalid channel count or stem {stem} for {count} channels"));
    }
    render_inner(bytes, frames, Some(stem),cache)
}

fn render_buffer(packed: &[u8], frames: usize, stem: Option<i32>) -> Result<Rendered, String> {
    render_inner(packed,frames,stem,None)
}

fn render_inner(packed:&[u8],frames:usize,stem:Option<i32>,mut cache:Option<&mut Premaster>)->Result<Rendered,String>{
    if !(1..=MAX_FRAMES).contains(&frames) {
        return Err(format!("render requires 1..={MAX_FRAMES} frames (15 minutes at 48 kHz)"));
    }
    let sr = ENGINE_SR;
    let channels: u16 = if stem.is_some() { 2 } else { 1 };
    let samples = frames * usize::from(channels);
    // The full plan, except fade/bypass and the four master floats, plus stem.
    // Automation remains in the key: changes to its topology force a cold mix.
    let mut mode = 0u32;
    let mut key = None;
    if let Some(c) = cache.as_deref_mut() {
        c.reused = false;
        if samples <= MAX_PREMASTER_SAMPLES && let Some(id) = stem {
            let start = 32 + 64 * u16::from_le_bytes([packed[20],packed[21]]) as usize + 48;
            if packed.len() < start+16 { return Err("truncated FX config".into()); }
            let mut h = blake3::Hasher::new();
            h.update(&id.to_le_bytes());
            h.update(&packed[..6]);
            h.update(&[packed[6]&!3]);
            h.update(&packed[7..start]);
            h.update(&packed[start+16..]);
            key=Some(h.finalize());
            mode=if c.key==key && c.pcm.len()==samples {2} else {1};
        }
    }
    let mut pcm = Vec::new();
    pcm.try_reserve_exact(if mode==0 {samples}else{2*samples}).map_err(|e| format!("allocate PCM: {e}"))?;
    pcm.resize(samples, 0f32);
    if mode==1 {pcm.resize(samples*2,0.);}
    if mode==2 {pcm.extend_from_slice(&cache.as_ref().unwrap().pcm);}
    let t0 = Instant::now();
    // SAFETY: slices live for the entire synchronous call, do not alias, and
    // both lengths count elements (stereo uses floats rather than frames).
    let (rc, trap) = unsafe {
        let rc = match stem {
            Some(id) if mode!=0 => render_staged(packed.as_ptr(),packed.len(),pcm.as_mut_ptr(),pcm.len(),sr,id,mode),
            Some(id) => render_project_ffi(packed.as_ptr(), packed.len(), pcm.as_mut_ptr(), pcm.len(), sr, id),
            None => render_events(packed.as_ptr(), packed.len(), pcm.as_mut_ptr(), pcm.len(), sr),
        };
        (rc, blood_last_trap_code())
    };
    let render_ms = t0.elapsed().as_secs_f64() * 1000.0;
    if trap != 0 { return Err(format!("Blood DSP trap {trap}")); }
    if rc != 0 {
        let op = if stem.is_some() { "render_project" } else { "render_events" };
        return Err(format!("{op} returned {rc}"));
    }
    if mode!=0 && let Some(c)=cache {
        if mode==1 {
            c.pcm=pcm.split_off(samples);
            c.key=key;
        } else {
            c.reused=true;
            pcm.truncate(samples);
        }
        pcm.shrink_to_fit();
    }
    let mut peak = 0f32;
    let mut sum_sq = 0f64;
    let mut silent = 0usize;
    for &v in &pcm {
        if !v.is_finite() { return Err("DSP returned non-finite samples".into()); }
        let a = v.abs();
        if a > peak { peak = a; }
        sum_sq += (v as f64) * (v as f64);
        if a < 0.001 { silent += 1; }
    }
    let rms = (sum_sq / pcm.len() as f64).sqrt();
    Ok(Rendered {
        channels,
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
    write_wav_channels(path, samples, sr, 1)
}

/// Publish only a complete file. Use the same directory for atomic rename;
/// create_new keeps concurrent writers from sharing a temporary file.
pub fn atomic_write(path: &Path, write: impl FnOnce(&mut dyn Write) -> std::io::Result<()>) -> Result<(), String> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let dir = path.parent().ok_or("missing output directory")?;
    fs::create_dir_all(dir).map_err(|e| format!("create dir {}: {e}", dir.display()))?;
    let temp = dir.join(format!(".hem-{}-{}.tmp", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed)));
    let file = fs::File::create_new(&temp).map_err(|e| format!("create {}: {e}", temp.display()))?;
    let result = (|| {
        let mut writer = BufWriter::with_capacity(64 * 1024, file);
        write(&mut writer)?;
        writer.flush()?;
        drop(writer);
        fs::rename(&temp, path)
    })();
    if result.is_err() { let _ = fs::remove_file(&temp); }
    result.map_err(|e| format!("write {}: {e}", path.display()))
}

fn wav_data_len(count: usize, channels: u16) -> Result<u32, String> {
    if !matches!(channels, 1 | 2) || !count.is_multiple_of(usize::from(channels)) {
        return Err("expected whole mono or stereo frames".into());
    }
    u32::try_from(count).ok().and_then(|n| n.checked_mul(2)).filter(|n| *n <= u32::MAX - 36)
        .ok_or_else(|| "WAV exceeds RIFF32 capacity".into())
}

pub fn write_wav_channels(path: &Path, samples: &[f32], sr: u32, channels: u16) -> Result<(), String> {
    let data_len = wav_data_len(samples.len(), channels)?;
    let align = channels * 2;
    let rate = sr.checked_mul(u32::from(align)).filter(|n| *n > 0).ok_or("invalid WAV sample rate")?;
    atomic_write(path, |out| {
        out.write_all(b"RIFF")?;
        out.write_all(&(36 + data_len).to_le_bytes())?;
        out.write_all(b"WAVEfmt ")?;
        out.write_all(&16u32.to_le_bytes())?;
        out.write_all(&1u16.to_le_bytes())?;
        out.write_all(&channels.to_le_bytes())?;
        out.write_all(&sr.to_le_bytes())?;
        out.write_all(&rate.to_le_bytes())?;
        out.write_all(&align.to_le_bytes())?;
        out.write_all(&16u16.to_le_bytes())?;
        out.write_all(b"data")?;
        out.write_all(&data_len.to_le_bytes())?;
        let mut block = [0u8; 8192];
        for chunk in samples.chunks(block.len() / 2) {
            for (dst, &v) in block.chunks_exact_mut(2).zip(chunk) {
                if !v.is_finite() { return Err(std::io::Error::other("non-finite WAV sample")); }
                dst.copy_from_slice(&((v.clamp(-1.0, 1.0) * 32767.0).round() as i16).to_le_bytes());
            }
            out.write_all(&block[..chunk.len() * 2])?;
        }
        Ok(())
    })
}

pub fn round4(v: f32) -> f64 { ((v as f64) * 10000.0).round() / 10000.0 }
pub fn round2(v: f64) -> f64 { (v * 100.0).round() / 100.0 }

#[cfg(test)]
mod tests {
    use super::*;

    fn test_stems_project() -> Vec<u8> {
        let ir = serde_json::json!({
            "irVersion": 1,
            "meta": {"title": "stems", "tempo": 120, "bars": 1, "durationSec": 0.25},
            "channels": [
                {"id": "a", "synth": "bell", "gainDb": -3, "pan": -0.2},
                {"id": "b", "synth": "pluck", "gainDb": -6, "pan": 0.35}
            ],
            "patterns": {"p": {"bars": 1, "notes": [
                {"ch": "a", "beat": 0, "dur": 0.25, "midi": 60, "freq": 0, "vel": 0.8},
                {"ch": "b", "beat": 0.125, "dur": 0.25, "midi": 67, "freq": 0, "vel": 0.6}
            ]}},
            "playlist": [{"pattern": "p", "bar": 0, "repeat": 1}],
            "automation": []
        });
        crate::render_plan::pack_project(&ir).unwrap()
    }

    #[test]
    fn render_stems_matches_sequential_render_packed_bit_exact() {
        let bytes = test_stems_project();
        let stems = [-1i32, 0, 1, 0, -1, 1];
        let sequential: Vec<Rendered> = stems
            .iter()
            .map(|&s| render_packed(&bytes, s).unwrap())
            .collect();
        let parallel = render_stems(&bytes, &stems).unwrap();
        assert_eq!(parallel.len(), sequential.len());
        for (p, s) in parallel.iter().zip(&sequential) {
            assert_eq!((p.channels, p.frames, p.sr), (s.channels, s.frames, s.sr));
            assert_eq!(p.channels, 2);
            assert!(p.peak > 0.0);
            let p_bits: Vec<u32> = p.pcm.iter().map(|v| v.to_bits()).collect();
            let s_bits: Vec<u32> = s.pcm.iter().map(|v| v.to_bits()).collect();
            assert_eq!(p_bits, s_bits);
        }
        // Master and individual stems must carry distinct audio.
        assert_ne!(parallel[0].pcm, parallel[1].pcm);
        assert_ne!(parallel[1].pcm, parallel[2].pcm);
        assert!(render_stems(&bytes, &[]).unwrap().is_empty());
    }

    #[test]
    fn render_stems_rejects_invalid_stem_indices() {
        let bytes = test_stems_project();
        assert!(render_stems(&bytes, &[0, 2]).is_err());
        assert!(render_stems(&bytes, &[-2, 0]).is_err());
        assert!(render_stems(&bytes, &[0, i32::MIN]).is_err());
        assert!(render_stems(&[0; 31], &[-1, 0]).is_err());
        assert!(render_stems(&[0; 31], &[]).unwrap().is_empty());
    }

    #[test]
    fn render_stems_reports_first_invalid_stem_deterministically() {
        let bytes = test_stems_project();
        for _ in 0..8 {
            let err = render_stems(&bytes, &[-1, -2, 17, 1]).err().unwrap();
            assert!(err.contains("stem -2"), "unexpected error: {err}");
            let err2 = render_stems(&bytes, &[0, 17, -2]).err().unwrap();
            assert!(err2.contains("stem 17"), "unexpected error: {err2}");
        }
    }

    #[test]
    fn render_stems_rejects_excessive_aggregate_pcm_before_allocation() {
        let mut header = [0u8; 32];
        header[..4].copy_from_slice(b"HMP2");
        header[12..16].copy_from_slice(&(MAX_FRAMES as u32).to_le_bytes());
        header[20..22].copy_from_slice(&256u16.to_le_bytes());
        // 2 stems * 43.2M frames * 2 channels = 172.8M f32 > MAX_STEMS_PCM_SAMPLES (128M).
        let err = render_stems(&header, &[-1, 0]).err().unwrap();
        assert!(err.contains("limit"), "unexpected error: {err}");
        let many = vec![0i32; 256];
        let err_many = render_stems(&header, &many).err().unwrap();
        assert!(err_many.contains("limit"), "unexpected error: {err_many}");
    }

    #[test]
    fn rejects_invalid_lengths_before_rendering() {
        assert!(wav_data_len(3, 2).is_err());
        assert!(wav_data_len(8, 0).is_err());
        assert!(wav_data_len(usize::MAX, 1).is_err());
        assert!(render_packed(&[0; 31], -1).is_err());
        assert!(render_buffer(&[], MAX_FRAMES + 1, None).is_err());
    }

    #[test]
    fn stereo_header_and_failed_write_preserve_destination() {
        let path = std::env::temp_dir().join(format!("hem-wav-{}.wav", std::process::id()));
        write_wav_channels(&path, &[0.; 16], ENGINE_SR, 2).unwrap();
        let bytes = fs::read(&path).unwrap();
        assert_eq!(bytes.len(), 76);
        assert_eq!(&bytes[22..24], &2u16.to_le_bytes());
        assert_eq!(&bytes[28..32], &192000u32.to_le_bytes());
        assert_eq!(&bytes[32..34], &4u16.to_le_bytes());
        assert!(write_wav(&path, &[f32::NAN], ENGINE_SR).is_err());
        assert_eq!(bytes, fs::read(&path).unwrap());
        fs::remove_file(path).unwrap();
    }
}

//! Issue #23 prototype: bounded streaming for long stereo HMP2 renders.
//!
//! IMPORTANT: Streaming synthesis vs output-only streaming
//! -------------------------------------------------------
//! On base commit `973a3dd`, the linked Blood engine (`engine/hmp2.blood`) only
//! exposes one-shot full-buffer entry points (`render_events`, `render_project`,
//! `render_staged`). It does NOT expose a stateful block-render session ABI.
//!
//! Therefore, this standalone example explicitly separates two paths:
//! 1. `stateful-rust-dsp` (`stateful-stream` / `stateful-offline`):
//!    TRUE streaming synthesis, stateful FX, and streaming WAV output in pure
//!    Rust. It parses real HMP2 v1/v2 binary plans (including ones produced by
//!    `hemiola::render_plan::pack_project`) and executes a persistent stateful
//!    DSP graph across arbitrary block sizes (including partial final blocks,
//!    multi-block automation ramps, FX tails, and end-of-render fades) using
//!    O(block_frames + fixed_fx_lines) memory. Its streaming output is compared
//!    sample-for-sample against an offline single-pass render of the SAME
//!    stateful DSP graph. Its voice oscillators are a Rust reference synth,
//!    NOT Blood's `HVoice` implementation.
//! 2. `blood-output-only`:
//!    Output-only streaming around the real `hemiola::engine::render_packed`
//!    FFI call. Synthesis still allocates the full `frames * 2` f32 stereo PCM
//!    buffer inside the host/Blood boundary; only the PCM16LE WAV writer runs
//!    in bounded chunks with atomic temp-file publish and cancellation checks.
//!
//! No production files are modified by this prototype.

use std::env;
use std::fmt;
use std::fs::{self, File};
use std::io::{BufWriter, Seek, SeekFrom, Write};
use std::mem::size_of;
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use hemiola::engine::{ENGINE_SR, render_packed};
use hemiola::render_plan::pack_project;
use serde_json::{Value, json};

const SAMPLE_RATE: u32 = ENGINE_SR;
const MAX_FRAMES: u64 = 43_200_000;
const MAX_CHANNELS: usize = 256;
const MAX_BUSES: usize = 128;
const MAX_EVENTS: usize = 65_536;
const MAX_AUTOS: usize = 65_536;
const FADE_FRAMES: usize = 480;
const WAV_IO_BUF_BYTES: usize = 64 * 1024;
const PCM16_SCRATCH_FRAMES: usize = 2048;

const REV_PRE_LEN: usize = 8192;
const REV_DIFF_SEG: usize = 512;
const REV_DIFF_LEN: usize = REV_DIFF_SEG * 4;
const REV_TANK_SEG: usize = 8192;
const REV_TANK_LEN: usize = REV_TANK_SEG * 8;
const DLY_LEN: usize = 65_536;
const CHO_LEN: usize = 2048;
const MAX_VOICES: usize = 1024;
const INIT_VOICES: usize = 64;

const FAR_FRAME: u64 = 1u64 << 60;

#[derive(Debug)]
enum StreamError {
    InvalidPlan(String),
    Unsupported(String),
    Cancelled { blocks_completed: usize, frames_written: u64 },
    Io(String),
    Dsp(String),
    Verify(String),
    Usage(String),
}

impl fmt::Display for StreamError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidPlan(s) => write!(f, "invalid HMP2 plan: {s}"),
            Self::Unsupported(s) => write!(f, "unsupported HMP2 feature: {s}"),
            Self::Cancelled {
                blocks_completed,
                frames_written,
            } => write!(
                f,
                "stream cancelled after {blocks_completed} blocks ({frames_written} frames)"
            ),
            Self::Io(s) => write!(f, "I/O error: {s}"),
            Self::Dsp(s) => write!(f, "DSP error: {s}"),
            Self::Verify(s) => write!(f, "verification failed: {s}"),
            Self::Usage(s) => write!(f, "{s}"),
        }
    }
}

// ============================================================================
// Binary helpers & HMP2 v1/v2 decoder (mirrors engine/hmp2.blood layout)
// ============================================================================

fn rd_u16(b: &[u8], o: usize) -> u16 {
    u16::from_le_bytes([b[o], b[o + 1]])
}

fn rd_u32(b: &[u8], o: usize) -> u32 {
    u32::from_le_bytes([b[o], b[o + 1], b[o + 2], b[o + 3]])
}

fn rd_f32(b: &[u8], o: usize) -> f32 {
    f32::from_bits(rd_u32(b, o))
}

fn put_u16(b: &mut [u8], o: usize, x: u16) {
    b[o..o + 2].copy_from_slice(&x.to_le_bytes());
}

fn put_u32(b: &mut [u8], o: usize, x: u32) {
    b[o..o + 4].copy_from_slice(&x.to_le_bytes());
}

fn put_f32(b: &mut [u8], o: usize, x: f32) {
    b[o..o + 4].copy_from_slice(&x.to_le_bytes());
}

fn clamp_f(x: f32, lo: f32, hi: f32) -> f32 {
    if !x.is_finite() {
        lo
    } else if x < lo {
        lo
    } else if x > hi {
        hi
    } else {
        x
    }
}

fn denorm(x: f32) -> f32 {
    if !x.is_finite() || x.abs() < 1.0e-18 {
        0.0
    } else {
        x
    }
}

#[derive(Clone, Debug)]
struct ChannelCfg {
    preset: u16,
    flags: u16,
    gain: f32,
    pan: f32,
    brightness: f32,
    space: f32,
    punch: f32,
    drive: f32,
    cutoff: f32,
    resonance: f32,
    sends: [f32; 3],
    tune: f32,
    sc_key: usize,
    sc_amount: f32,
    sc_release: f32,
    ap_rate_hz: f32,
    ap_depth: f32,
    // HMP2 v2 extensions
    bus: Option<usize>,
    attack: f32,
    decay: f32,
    sustain: f32,
    release: f32,
    delay_sec: f32,
    delay_fb: f32,
    delay_mix: f32,
}

#[derive(Clone, Debug)]
struct BusCfg {
    parent: Option<usize>,
    flags: u32,
    gain: f32,
    pan: f32,
    comp_thresh_db: f32,
    comp_ratio: f32,
    lowpass_hz: f32,
    drive: f32,
}

#[derive(Clone, Copy, Debug)]
struct FxCfg {
    rev_decay: f32,
    rev_damp: f32,
    rev_predelay_ms: f32,
    rev_return: f32,
    dly_ms: f32,
    dly_feedback: f32,
    dly_return: f32,
    dly_cutoff_hz: f32,
    cho_rate: f32,
    cho_depth: f32,
    cho_mix: f32,
    cho_return: f32,
    master_gain: f32,
    comp_thresh_db: f32,
    comp_ratio: f32,
    ceiling: f32,
}

#[derive(Clone, Copy, Debug)]
struct NoteEvent {
    frame: u64,
    length: u64,
    freq: f32,
    gain: f32,
    channel: u16,
    preset_override: u16,
    seed: u32,
}

#[derive(Clone, Copy, Debug)]
struct AutoPoint {
    frame: u64,
    ramp: u64,
    value: f32,
    target: u16,
    param: u8,
    curve: u8,
}

#[derive(Clone, Debug)]
struct Hmp2Plan {
    version: u16,
    flags: u16,
    frames: usize,
    channels: Vec<ChannelCfg>,
    buses: Vec<BusCfg>,
    fx: FxCfg,
    events: Vec<NoteEvent>,
    autos: Vec<AutoPoint>,
    raw_bytes_len: usize,
}

impl Hmp2Plan {
    fn parse(buf: &[u8]) -> Result<Self, StreamError> {
        if buf.len() < 32 {
            return Err(StreamError::InvalidPlan("buffer shorter than 32-byte header".into()));
        }
        if &buf[0..4] != b"HMP2" {
            return Err(StreamError::InvalidPlan("missing HMP2 magic".into()));
        }
        let version = rd_u16(buf, 4);
        if version != 1 && version != 2 {
            return Err(StreamError::InvalidPlan(format!("unsupported version {version}")));
        }
        let flags = rd_u16(buf, 6);
        if flags > 11 {
            return Err(StreamError::InvalidPlan(format!("invalid flags {flags}")));
        }
        if flags & (4 | 8) != 0 {
            return Err(StreamError::Unsupported(
                "HMP2 dense/paged sample planes (flags bit 2/3) are not decoded by the standalone Rust DSP prototype".into(),
            ));
        }
        let total = rd_u32(buf, 8) as usize;
        let frames = rd_u32(buf, 12) as u64;
        let sr = rd_u32(buf, 16);
        let ch_count = rd_u16(buf, 20) as usize;
        let bus_count = rd_u16(buf, 22) as usize;
        let ec = rd_u32(buf, 24) as usize;
        let ac = rd_u32(buf, 28) as usize;

        if version == 1 && bus_count != 0 {
            return Err(StreamError::InvalidPlan("v1 header must have reserved=0".into()));
        }
        if sr != SAMPLE_RATE {
            return Err(StreamError::InvalidPlan(format!("expected {SAMPLE_RATE} Hz, got {sr}")));
        }
        if !(1..=MAX_CHANNELS).contains(&ch_count)
            || bus_count > MAX_BUSES
            || ec > MAX_EVENTS
            || ac > MAX_AUTOS
            || !(1..=MAX_FRAMES).contains(&frames)
        {
            return Err(StreamError::InvalidPlan("header count or frame limit out of range".into()));
        }

        let ch_off = 32usize;
        let fx_off = ch_off
            .checked_add(ch_count * 64)
            .ok_or_else(|| StreamError::InvalidPlan("channel offset overflow".into()))?;
        let ev_off = fx_off
            .checked_add(64)
            .ok_or_else(|| StreamError::InvalidPlan("fx offset overflow".into()))?;
        let au_off = ev_off
            .checked_add(ec * 32)
            .ok_or_else(|| StreamError::InvalidPlan("event offset overflow".into()))?;
        let mut end = au_off
            .checked_add(ac * 16)
            .ok_or_else(|| StreamError::InvalidPlan("auto offset overflow".into()))?;
        let ext_off = if version == 2 {
            let start = end;
            end = end
                .checked_add((ch_count + bus_count) * 32)
                .ok_or_else(|| StreamError::InvalidPlan("ext offset overflow".into()))?;
            Some(start)
        } else {
            None
        };
        let aligned = end.next_multiple_of(8);
        if total != aligned || total != buf.len() {
            return Err(StreamError::InvalidPlan(format!(
                "length mismatch: header total={total}, expected={aligned}, actual={}",
                buf.len()
            )));
        }
        if buf[end..total].iter().any(|&x| x != 0) {
            return Err(StreamError::InvalidPlan("non-zero alignment padding".into()));
        }

        let mut channels = Vec::with_capacity(ch_count);
        for c in 0..ch_count {
            let p = ch_off + c * 64;
            let preset = rd_u16(buf, p);
            let cf = rd_u16(buf, p + 2);
            if preset > 15 || cf > 255 || (cf & 48) == 48 {
                return Err(StreamError::InvalidPlan(format!("invalid channel {c} header")));
            }
            let (sc_key, sc_amount, sc_release) = if cf & 64 != 0 {
                let key = rd_u16(buf, p + 52) as usize;
                let amt = rd_u16(buf, p + 54) as f32 / 65535.0;
                let rel = rd_f32(buf, p + 56);
                if key == 0 || key > ch_count || key == c + 1 || !(1.0e-6..=0.005).contains(&rel) {
                    return Err(StreamError::InvalidPlan(format!("invalid sidechain on ch {c}")));
                }
                (key - 1, amt, rel)
            } else {
                (0, 0.0, 0.0)
            };
            let (ap_rate_hz, ap_depth) = if cf & 128 != 0 {
                let rate_milli = rd_u16(buf, p + 60);
                let depth = rd_u16(buf, p + 62) as f32 / 65535.0;
                if !(10..=20000).contains(&rate_milli) {
                    return Err(StreamError::InvalidPlan(format!("invalid autoPan on ch {c}")));
                }
                (rate_milli as f32 / 1000.0, depth)
            } else {
                (0.0, 0.0)
            };
            let (bus, attack, decay, sustain, release, delay_sec, delay_fb, delay_mix) =
                if let Some(ext) = ext_off {
                    let xp = ext + c * 32;
                    let raw_bus = rd_u32(buf, xp);
                    let bus = if raw_bus == u32::MAX {
                        None
                    } else if (raw_bus as usize) < bus_count {
                        Some(raw_bus as usize)
                    } else {
                        return Err(StreamError::InvalidPlan(format!("invalid bus route on ch {c}")));
                    };
                    (
                        bus,
                        rd_f32(buf, xp + 4),
                        rd_f32(buf, xp + 8),
                        rd_f32(buf, xp + 12),
                        rd_f32(buf, xp + 16),
                        clamp_f(rd_f32(buf, xp + 20), 0.0, 2.0),
                        clamp_f(rd_f32(buf, xp + 24), 0.0, 0.9),
                        clamp_f(rd_f32(buf, xp + 28), 0.0, 1.0),
                    )
                } else {
                    (None, -1.0, -1.0, -1.0, -1.0, 0.0, 0.35, 0.3)
                };
            channels.push(ChannelCfg {
                preset,
                flags: cf,
                gain: clamp_f(rd_f32(buf, p + 4), 0.0, 2.0),
                pan: clamp_f(rd_f32(buf, p + 8), -1.0, 1.0),
                brightness: clamp_f(rd_f32(buf, p + 12), 0.0, 1.0),
                space: clamp_f(rd_f32(buf, p + 16), 0.0, 1.0),
                punch: clamp_f(rd_f32(buf, p + 20), 0.0, 1.0),
                drive: clamp_f(rd_f32(buf, p + 24), 0.0, 1.0),
                cutoff: rd_f32(buf, p + 28),
                resonance: rd_f32(buf, p + 32),
                sends: [
                    clamp_f(rd_f32(buf, p + 36), 0.0, 1.0),
                    clamp_f(rd_f32(buf, p + 40), 0.0, 1.0),
                    clamp_f(rd_f32(buf, p + 44), 0.0, 1.0),
                ],
                tune: clamp_f(rd_f32(buf, p + 48), -24.0, 24.0),
                sc_key,
                sc_amount,
                sc_release,
                ap_rate_hz,
                ap_depth,
                bus,
                attack,
                decay,
                sustain,
                release,
                delay_sec,
                delay_fb,
                delay_mix,
            });
        }

        let mut buses = Vec::with_capacity(bus_count);
        if let Some(ext) = ext_off {
            let bus_base = ext + ch_count * 32;
            for b in 0..bus_count {
                let p = bus_base + b * 32;
                let par_raw = rd_u32(buf, p);
                let parent = if par_raw == u32::MAX {
                    None
                } else if (par_raw as usize) > b && (par_raw as usize) < bus_count {
                    Some(par_raw as usize)
                } else {
                    return Err(StreamError::InvalidPlan(format!("invalid parent on bus {b}")));
                };
                buses.push(BusCfg {
                    parent,
                    flags: rd_u32(buf, p + 4),
                    gain: clamp_f(rd_f32(buf, p + 8), 0.0, 4.0),
                    pan: clamp_f(rd_f32(buf, p + 12), -1.0, 1.0),
                    comp_thresh_db: clamp_f(rd_f32(buf, p + 16), -60.0, 0.0),
                    comp_ratio: clamp_f(rd_f32(buf, p + 20), 1.0, 20.0),
                    lowpass_hz: rd_f32(buf, p + 24),
                    drive: clamp_f(rd_f32(buf, p + 28), 0.0, 1.0),
                });
            }
        }

        let fx = FxCfg {
            rev_decay: clamp_f(rd_f32(buf, fx_off), 0.2, 8.0),
            rev_damp: clamp_f(rd_f32(buf, fx_off + 4), 0.0, 1.0),
            rev_predelay_ms: clamp_f(rd_f32(buf, fx_off + 8), 0.0, 150.0),
            rev_return: clamp_f(rd_f32(buf, fx_off + 12), 0.0, 1.5),
            dly_ms: clamp_f(rd_f32(buf, fx_off + 16), 20.0, 1300.0),
            dly_feedback: clamp_f(rd_f32(buf, fx_off + 20), 0.0, 0.82),
            dly_return: clamp_f(rd_f32(buf, fx_off + 24), 0.0, 1.5),
            dly_cutoff_hz: rd_f32(buf, fx_off + 28),
            cho_rate: clamp_f(rd_f32(buf, fx_off + 32), 0.05, 8.0),
            cho_depth: clamp_f(rd_f32(buf, fx_off + 36), 0.0, 2.0),
            cho_mix: clamp_f(rd_f32(buf, fx_off + 40), 0.0, 1.0),
            cho_return: clamp_f(rd_f32(buf, fx_off + 44), 0.0, 1.5),
            master_gain: clamp_f(rd_f32(buf, fx_off + 48), 0.0, 2.0),
            comp_thresh_db: clamp_f(rd_f32(buf, fx_off + 52), -30.0, 0.0),
            comp_ratio: clamp_f(rd_f32(buf, fx_off + 56), 1.2, 12.0),
            ceiling: clamp_f(rd_f32(buf, fx_off + 60), 0.5, 0.98),
        };

        let mut events = Vec::with_capacity(ec);
        let mut prev_ev_frame = 0u64;
        for i in 0..ec {
            let p = ev_off + i * 32;
            let frame = rd_u32(buf, p) as u64;
            let length = rd_u32(buf, p + 4) as u64;
            let freq = rd_f32(buf, p + 8);
            let gain = rd_f32(buf, p + 12);
            let channel = rd_u16(buf, p + 16);
            let preset_override = rd_u16(buf, p + 18);
            let seed = rd_u32(buf, p + 20);
            if frame >= frames
                || length == 0
                || channel as usize >= ch_count
                || (preset_override != u16::MAX && preset_override > 15)
                || !(0.0..=24000.0).contains(&freq)
                || !(0.0..=1.25).contains(&gain)
                || buf[p+24..p+32].iter().any(|&v| v != 0)
            {
                return Err(StreamError::InvalidPlan(format!("invalid event {i}")));
            }
            if i > 0 && frame < prev_ev_frame {
                return Err(StreamError::InvalidPlan(format!("unsorted event {i}")));
            }
            prev_ev_frame = frame;
            events.push(NoteEvent {
                frame,
                length,
                freq,
                gain,
                channel,
                preset_override,
                seed,
            });
        }

        let mut autos = Vec::with_capacity(ac);
        let mut last_key = 0u32;
        let mut last_frame = 0u64;
        for i in 0..ac {
            let p = au_off + i * 16;
            let frame = rd_u32(buf, p) as u64;
            let ramp = rd_u32(buf, p + 4) as u64;
            let value = rd_f32(buf, p + 8);
            let target = rd_u16(buf, p + 12);
            let param = buf[p + 14];
            let curve = buf[p + 15];
            let valid_value = match param {
                0 | 11 | 18 => (0.0..=2.0).contains(&value),
                1 => (-1.0..=1.0).contains(&value),
                2 => value == 0.0 || (20.0..=20000.0).contains(&value),
                3..=10 | 14 => (0.0..=1.0).contains(&value),
                12 | 13 => (0.0..=1.5).contains(&value),
                15 => (0.2..=8.0).contains(&value),
                16 => (20.0..=1300.0).contains(&value),
                17 => (0.0..=0.82).contains(&value),
                _ => false,
            };
            if frame >= frames || !valid_value || curve > 2
                || (target == u16::MAX) != (param >= 11)
                || (curve == 1 && (!matches!(param, 2 | 15 | 16) || (ramp > 0 && value <= 0.0)))
            {
                return Err(StreamError::InvalidPlan(format!("invalid automation point {i}")));
            }
            if target != u16::MAX && target as usize >= ch_count {
                return Err(StreamError::InvalidPlan(format!("invalid auto target {target}")));
            }
            let key = (target as u32) * 32 + param as u32;
            if i > 0 && (key < last_key || (key == last_key && frame <= last_frame)) {
                return Err(StreamError::InvalidPlan(format!("unsorted automation point {i}")));
            }
            last_key = key;
            last_frame = frame;
            autos.push(AutoPoint {
                frame,
                ramp,
                value,
                target,
                param,
                curve,
            });
        }

        Ok(Self {
            version,
            flags,
            frames: frames as usize,
            channels,
            buses,
            fx,
            events,
            autos,
            raw_bytes_len: buf.len(),
        })
    }

    fn base_param_value(&self, target: u16, param: u8) -> f32 {
        if target == u16::MAX {
            match param {
                11 => self.fx.master_gain,
                12 => self.fx.rev_return,
                13 => self.fx.dly_return,
                14 => self.fx.cho_mix,
                15 => self.fx.rev_decay,
                16 => self.fx.dly_ms,
                17 => self.fx.dly_feedback,
                _ => self.fx.cho_depth,
            }
        } else {
            let c = &self.channels[target as usize];
            match param {
                0 => c.gain,
                1 => c.pan,
                2 => c.cutoff,
                3 => c.resonance,
                4 => c.brightness,
                5 => c.space,
                6 => c.punch,
                7 => c.drive,
                8 => c.sends[0],
                9 => c.sends[1],
                _ => c.sends[2],
            }
        }
    }
}

/// Build a synthetic HMP2 v1 binary directly (no JS/ProjectIR overhead) for
/// fast long-duration memory benchmarks and deterministic edge tests.
fn build_synthetic_hmp2(
    frames: usize,
    fade: bool,
    bypass_comp: bool,
    fx: FxCfg,
    events: &[NoteEvent],
    autos: &[AutoPoint],
) -> Vec<u8> {
    let channels = 2usize;
    let total = 32 + channels * 64 + 64 + events.len() * 32 + autos.len() * 16;
    let aligned = total.next_multiple_of(8);
    let mut b = vec![0u8; aligned];
    b[0..4].copy_from_slice(b"HMP2");
    put_u16(&mut b, 4, 1);
    let mut flags: u16 = 0;
    if fade {
        flags |= 1;
    }
    if bypass_comp {
        flags |= 2;
    }
    put_u16(&mut b, 6, flags);
    put_u32(&mut b, 8, aligned as u32);
    put_u32(&mut b, 12, frames as u32);
    put_u32(&mut b, 16, SAMPLE_RATE);
    put_u16(&mut b, 20, channels as u16);
    put_u16(&mut b, 22, 0);
    put_u32(&mut b, 24, events.len() as u32);
    put_u32(&mut b, 28, autos.len() as u32);

    // Ch 0: bell/lead with filter + drive + reverb/delay/chorus sends.
    let c0 = 32usize;
    put_u16(&mut b, c0, 0);
    put_u16(&mut b, c0 + 2, 4 | 8);
    for (j, x) in [0.75f32, -0.35, 0.72, 0.65, 0.6, 0.25, 3200.0, 0.28, 0.55, 0.50, 0.35, 0.0]
        .into_iter()
        .enumerate()
    {
        put_f32(&mut b, c0 + 4 + j * 4, x);
    }
    // Ch 1: bass/pluck with filter + subtle reverb/delay sends.
    let c1 = 32 + 64;
    put_u16(&mut b, c1, 9);
    put_u16(&mut b, c1 + 2, 4);
    for (j, x) in [0.65f32, 0.25, 0.55, 0.45, 0.5, 0.0, 1400.0, 0.2, 0.22, 0.20, 0.15, 0.0]
        .into_iter()
        .enumerate()
    {
        put_f32(&mut b, c1 + 4 + j * 4, x);
    }

    let fx_off = 32 + channels * 64;
    for (i, x) in [
        fx.rev_decay,
        fx.rev_damp,
        fx.rev_predelay_ms,
        fx.rev_return,
        fx.dly_ms,
        fx.dly_feedback,
        fx.dly_return,
        0.0,
        fx.cho_rate,
        fx.cho_depth,
        fx.cho_mix,
        fx.cho_return,
        fx.master_gain,
        fx.comp_thresh_db,
        fx.comp_ratio,
        fx.ceiling,
    ]
    .into_iter()
    .enumerate()
    {
        put_f32(&mut b, fx_off + i * 4, x);
    }

    let mut o = fx_off + 64;
    for ev in events {
        put_u32(&mut b, o, ev.frame as u32);
        put_u32(&mut b, o + 4, ev.length as u32);
        put_f32(&mut b, o + 8, ev.freq);
        put_f32(&mut b, o + 12, ev.gain);
        put_u16(&mut b, o + 16, ev.channel);
        put_u16(&mut b, o + 18, ev.preset_override);
        put_u32(&mut b, o + 20, ev.seed);
        o += 32;
    }
    for a in autos {
        put_u32(&mut b, o, a.frame as u32);
        put_u32(&mut b, o + 4, a.ramp as u32);
        put_f32(&mut b, o + 8, a.value);
        put_u16(&mut b, o + 12, a.target);
        b[o + 14] = a.param;
        b[o + 15] = a.curve;
        o += 16;
    }
    b
}

fn default_fx() -> FxCfg {
    FxCfg {
        rev_decay: 2.2,
        rev_damp: 0.42,
        rev_predelay_ms: 18.0,
        rev_return: 0.72,
        dly_ms: 280.0,
        dly_feedback: 0.48,
        dly_return: 0.52,
        dly_cutoff_hz: 0.0,
        cho_rate: 0.75,
        cho_depth: 0.7,
        cho_mix: 0.55,
        cho_return: 0.45,
        master_gain: 0.9,
        comp_thresh_db: -12.0,
        comp_ratio: 3.0,
        ceiling: 0.96,
    }
}

fn make_long_benchmark_plan(duration_sec: f64, fade: bool) -> Result<Vec<u8>, StreamError> {
    let frames = (duration_sec * SAMPLE_RATE as f64).round() as usize;
    if !(1..=MAX_FRAMES as usize).contains(&frames) {
        return Err(StreamError::Usage(format!(
            "durationSec yields {frames} frames, outside 1..={MAX_FRAMES}"
        )));
    }
    let step = (SAMPLE_RATE as usize) / 2; // 2 notes/sec
    let freqs = [220.0f32, 261.63, 329.63, 392.0, 440.0, 329.63, 293.66, 246.94];
    let mut events = Vec::new();
    let mut f = 0usize;
    let mut idx = 0usize;
    while f < frames && events.len() < MAX_EVENTS {
        let len = (step / 2).max(1);
        events.push(NoteEvent {
            frame: f as u64,
            length: len as u64,
            freq: freqs[idx % freqs.len()],
            gain: 0.55,
            channel: (idx & 1) as u16,
            preset_override: u16::MAX,
            seed: (idx as u32).wrapping_add(1),
        });
        f += step;
        idx += 1;
    }
    let mut autos = Vec::new();
    if frames > 1000 {
        autos.push(AutoPoint {
            frame: 0,
            ramp: 0,
            value: 900.0,
            target: 0,
            param: 2,
            curve: 0,
        });
        autos.push(AutoPoint {
            frame: (frames / 2) as u64,
            ramp: (frames / 2) as u64,
            value: 4800.0,
            target: 0,
            param: 2,
            curve: 1,
        });
        autos.push(AutoPoint {
            frame: 0,
            ramp: 0,
            value: -0.6,
            target: 0,
            param: 1,
            curve: 0,
        });
        autos.push(AutoPoint {
            frame: (frames / 3) as u64,
            ramp: (frames / 3) as u64,
            value: 0.6,
            target: 0,
            param: 1,
            curve: 0,
        });
    }
    autos.sort_by_key(|a| ((a.target as u32) * 32 + a.param as u32, a.frame));
    Ok(build_synthetic_hmp2(frames, fade, false, default_fx(), &events, &autos))
}

// ============================================================================
// Pure-Rust stateful DSP mirroring engine/mix.blood, routes.blood, lanes.blood
// ============================================================================

fn mx_sin01(phase: f32) -> f32 {
    let mut p = phase - phase.floor();
    if !p.is_finite() {
        p = 0.0;
    }
    let mut sign = 1.0f32;
    if p > 0.5 {
        sign = -1.0;
        p -= 0.5;
    }
    if p > 0.25 {
        p = 0.5 - p;
    }
    let w = p * std::f32::consts::TAU;
    let w2 = w * w;
    let s = w
        * (1.0
            - w2 * (0.166_666_67
                - w2 * (0.008_333_333
                    - w2 * (0.000_198_412_7 - w2 * 0.000_002_755_732))));
    sign * s
}

fn mx_cos01(phase: f32) -> f32 {
    mx_sin01(phase + 0.25)
}

fn mx_tanh7(x: f32) -> f32 {
    if !x.is_finite() {
        return 0.0;
    }
    if x >= 3.5 {
        return 1.0;
    }
    if x <= -3.5 {
        return -1.0;
    }
    let x2 = x * x;
    let num = x * (945.0 + x2 * (105.0 + x2));
    let den = 945.0 + x2 * (420.0 + x2 * 15.0);
    clamp_f(num / den, -1.0, 1.0)
}

fn mx_hermite4(y0: f32, y1: f32, y2: f32, y3: f32, t: f32) -> f32 {
    let c0 = y1;
    let c1 = 0.5 * (y2 - y0);
    let c2 = y0 - 2.5 * y1 + 2.0 * y2 - 0.5 * y3;
    let c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
    ((c3 * t + c2) * t + c1) * t + c0
}

fn mx_svf_g(cutoff_hz: f32) -> f32 {
    let fc = clamp_f(cutoff_hz, 20.0, 18_000.0);
    let p = fc * (1.0 / 96_000.0);
    let s = mx_sin01(p);
    let c = mx_cos01(p);
    if c < 1.0e-5 { 1.0 } else { s / c }
}

fn mx_soft_limit(x: f32, ceiling: f32) -> f32 {
    if !x.is_finite() {
        return 0.0;
    }
    let ceil = clamp_f(ceiling, 0.5, 0.98);
    let y = x / (1.0 + 0.35 * x.abs());
    clamp_f(y, -ceil, ceil)
}

struct LanesState {
    channels: usize,
    active_lanes: Vec<usize>,
    cursor: Vec<usize>,
    end_idx: Vec<usize>,
    next_frame: Vec<u64>,
    mode: Vec<u8>,
    has_start: Vec<bool>,
    start_val: Vec<f32>,
    target_val: Vec<f32>,
    start_frame: Vec<u64>,
    end_frame: Vec<u64>,
    inv_ramp: Vec<f32>,
    log_ratio: Vec<f32>,
    next_event_frame: u64,
    frame: u64,
}

impl LanesState {
    fn slot(channels: usize, target: u16, param: u8) -> Option<usize> {
        if target == u16::MAX {
            if (11..=18).contains(&param) {
                Some(channels * 11 + (param - 11) as usize)
            } else {
                None
            }
        } else if (target as usize) < channels && param <= 10 {
            Some((target as usize) * 11 + param as usize)
        } else {
            None
        }
    }

    fn interp(
        mode: u8,
        sv: f32,
        tv: f32,
        start_f: u64,
        end_f: u64,
        f: u64,
        inv_ramp: f32,
        log_ratio: f32,
    ) -> f32 {
        if f >= end_f {
            return tv;
        }
        if f <= start_f {
            return sv;
        }
        let t = clamp_f((f - start_f) as f32 * inv_ramp, 0.0, 1.0);
        if mode == 2 || sv <= 0.0 || tv <= 0.0 {
            sv + (tv - sv) * t
        } else {
            let v = sv * (log_ratio * t).exp2();
            let lo = sv.min(tv);
            let hi = sv.max(tv);
            clamp_f(v, lo, hi)
        }
    }

    fn new(plan: &Hmp2Plan) -> Self {
        let channels = plan.channels.len();
        let num_lanes = channels * 11 + 8;
        let mut active_lanes = Vec::new();
        let mut cursor = vec![0usize; num_lanes];
        let mut end_idx = vec![0usize; num_lanes];
        let mut next_frame = vec![FAR_FRAME; num_lanes];
        let mut has_start = vec![false; num_lanes];
        let mut start_val = vec![0.0f32; num_lanes];
        let mut next_event_frame = FAR_FRAME;

        let mut ai = 0usize;
        while ai < plan.autos.len() {
            let a = plan.autos[ai];
            if let Some(slot) = Self::slot(channels, a.target, a.param) {
                let start_ai = ai;
                ai += 1;
                while ai < plan.autos.len()
                    && plan.autos[ai].target == a.target
                    && plan.autos[ai].param == a.param
                {
                    ai += 1;
                }
                cursor[slot] = start_ai;
                end_idx[slot] = ai;
                next_frame[slot] = a.frame;
                start_val[slot] = plan.base_param_value(a.target, a.param);
                has_start[slot] = true;
                active_lanes.push(slot);
                if a.frame < next_event_frame {
                    next_event_frame = a.frame;
                }
            } else {
                ai += 1;
            }
        }

        Self {
            channels,
            active_lanes,
            cursor,
            end_idx,
            next_frame,
            mode: vec![0u8; num_lanes],
            has_start,
            start_val,
            target_val: vec![0.0f32; num_lanes],
            start_frame: vec![0u64; num_lanes],
            end_frame: vec![0u64; num_lanes],
            inv_ramp: vec![0.0f32; num_lanes],
            log_ratio: vec![0.0f32; num_lanes],
            next_event_frame,
            frame: 0,
        }
    }

    fn advance(&mut self, autos: &[AutoPoint], frame: u64) {
        self.frame = frame;
        if frame < self.next_event_frame {
            return;
        }
        let mut new_min = FAR_FRAME;
        for &slot in &self.active_lanes {
            let mut nf = self.next_frame[slot];
            if nf <= frame {
                let mut cur = self.cursor[slot];
                let end_i = self.end_idx[slot];
                while cur < end_i {
                    let ev = autos[cur];
                    if ev.frame > frame {
                        break;
                    }
                    if ev.ramp == 0 || ev.curve == 2 {
                        self.mode[slot] = 1;
                        self.has_start[slot] = true;
                        self.start_val[slot] = ev.value;
                        self.target_val[slot] = ev.value;
                        self.start_frame[slot] = ev.frame;
                        self.end_frame[slot] = ev.frame;
                        self.inv_ramp[slot] = 0.0;
                        self.log_ratio[slot] = 0.0;
                    } else {
                        let prev_mode = self.mode[slot];
                        let (has_prev, prev_val) = if prev_mode == 0 {
                            (self.has_start[slot], self.start_val[slot])
                        } else if prev_mode == 1 || ev.frame >= self.end_frame[slot] {
                            (true, self.target_val[slot])
                        } else if self.has_start[slot] {
                            (
                                true,
                                Self::interp(
                                    prev_mode,
                                    self.start_val[slot],
                                    self.target_val[slot],
                                    self.start_frame[slot],
                                    self.end_frame[slot],
                                    ev.frame,
                                    self.inv_ramp[slot],
                                    self.log_ratio[slot],
                                ),
                            )
                        } else {
                            (false, 0.0)
                        };
                        self.has_start[slot] = has_prev;
                        self.start_val[slot] = prev_val;
                        self.target_val[slot] = ev.value;
                        self.start_frame[slot] = ev.frame;
                        self.end_frame[slot] = ev.frame + ev.ramp;
                        self.inv_ramp[slot] = 1.0 / ev.ramp as f32;
                        if ev.curve == 1 && has_prev && prev_val > 0.0 && ev.value > 0.0 {
                            self.mode[slot] = 3;
                            self.log_ratio[slot] = (ev.value / prev_val).log2();
                        } else if ev.curve == 1 && !has_prev {
                            self.mode[slot] = 3;
                            self.log_ratio[slot] = 0.0;
                        } else {
                            self.mode[slot] = 2;
                            self.log_ratio[slot] = 0.0;
                        }
                    }
                    cur += 1;
                }
                self.cursor[slot] = cur;
                nf = if cur < end_i { autos[cur].frame } else { FAR_FRAME };
                self.next_frame[slot] = nf;
            }
            if nf < new_min {
                new_min = nf;
            }
        }
        self.next_event_frame = new_min;
    }

    fn value(&self, target: u16, param: u8, fallback: f32) -> f32 {
        let Some(slot) = Self::slot(self.channels, target, param) else {
            return fallback;
        };
        let mode = self.mode[slot];
        if mode == 0 {
            return fallback;
        }
        if mode == 1 {
            return self.target_val[slot];
        }
        if !self.has_start[slot] {
            return self.target_val[slot];
        }
        Self::interp(
            mode,
            self.start_val[slot],
            self.target_val[slot],
            self.start_frame[slot],
            self.end_frame[slot],
            self.frame,
            self.inv_ramp[slot],
            self.log_ratio[slot],
        )
    }

    fn heap_bytes(&self) -> usize {
        self.active_lanes.capacity() * size_of::<usize>()
            + (self.cursor.capacity() + self.end_idx.capacity()) * size_of::<usize>()
            + (self.next_frame.capacity() + self.start_frame.capacity() + self.end_frame.capacity())
                * size_of::<u64>()
            + self.mode.capacity()
            + self.has_start.capacity()
            + (self.start_val.capacity()
                + self.target_val.capacity()
                + self.inv_ramp.capacity()
                + self.log_ratio.capacity())
                * size_of::<f32>()
    }
}

/// Pure-Rust stateful voice oscillator/ADSR pool (reference synth mirroring
/// HMP2 voice scheduling, pooling, release gating, and oldest-voice stealing).
#[derive(Clone, Copy)]
struct Voice {
    active: bool,
    released: bool,
    preset: u16,
    phase: f32,
    mod_phase: f32,
    freq: f32,
    vel: f32,
    bright: f32,
    punch: f32,
    env: f32,
    stage: u8, // 0=idle, 1=attack, 2=decay, 3=sustain, 4=release
    atk_step: f32,
    dec_mul: f32,
    sustain: f32,
    rel_mul: f32,
    rng: u32,
    start_frame: u64,
    gate_end: u64,
    ch: u16,
}

impl Voice {
    fn new() -> Self {
        Self {
            active: false,
            released: false,
            preset: 0,
            phase: 0.0,
            mod_phase: 0.0,
            freq: 440.0,
            vel: 0.0,
            bright: 0.5,
            punch: 0.5,
            env: 0.0,
            stage: 0,
            atk_step: 1.0 / 240.0,
            dec_mul: 0.9995,
            sustain: 0.4,
            rel_mul: 0.9993,
            rng: 1,
            start_frame: 0,
            gate_end: 0,
            ch: 0,
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn trigger(
        &mut self,
        preset: u16,
        freq: f32,
        vel: f32,
        seed: u32,
        bright: f32,
        punch: f32,
        a: f32,
        d: f32,
        s: f32,
        r: f32,
        start_frame: u64,
        gate_end: u64,
        ch: u16,
    ) {
        let atk_s = if a >= 0.0 { a.max(0.0005) } else { if preset == 2 || preset == 7 { 0.08 } else { 0.003 } };
        let dec_s = if d >= 0.0 { d.max(0.005) } else { if preset >= 10 { 0.14 } else { 0.35 } };
        let sus = if s >= 0.0 { clamp_f(s, 0.0, 1.0) } else { if preset >= 10 { 0.0 } else { 0.38 } };
        let rel_s = if r >= 0.0 { r.max(0.005) } else { if preset >= 10 { 0.08 } else { 0.22 } };
        self.active = true;
        self.released = false;
        self.preset = preset;
        self.phase = 0.0;
        self.mod_phase = 0.0;
        self.freq = clamp_f(freq, 20.0, 16_000.0);
        self.vel = clamp_f(vel, 0.0, 1.25);
        self.bright = clamp_f(bright, 0.0, 1.0);
        self.punch = clamp_f(punch, 0.0, 1.0);
        self.env = 0.0;
        self.stage = 1;
        self.atk_step = 1.0 / (atk_s * SAMPLE_RATE as f32).max(1.0);
        self.dec_mul = (-6.907755 / (dec_s * SAMPLE_RATE as f32).max(1.0)).exp();
        self.sustain = sus;
        self.rel_mul = (-6.907755 / (rel_s * SAMPLE_RATE as f32).max(1.0)).exp();
        self.rng = if seed == 0 { 0x9E37_79B9 } else { seed };
        self.start_frame = start_frame;
        self.gate_end = gate_end;
        self.ch = ch;
    }

    fn release(&mut self) {
        self.released = true;
        if self.active && self.stage != 0 {
            self.stage = 4;
        }
    }

    fn next_noise(&mut self) -> f32 {
        let mut x = self.rng;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.rng = x;
        (x as f32 / u32::MAX as f32) * 2.0 - 1.0
    }

    fn step(&mut self) -> f32 {
        if !self.active {
            return 0.0;
        }
        match self.stage {
            1 => {
                self.env += self.atk_step;
                if self.env >= 1.0 {
                    self.env = 1.0;
                    self.stage = 2;
                }
            }
            2 => {
                self.env = self.sustain + (self.env - self.sustain) * self.dec_mul;
                if self.env <= self.sustain + 1.0e-4 {
                    self.env = self.sustain;
                    self.stage = if self.sustain <= 1.0e-4 { 4 } else { 3 };
                }
            }
            3 => {}
            4 => {
                self.env *= self.rel_mul;
                if self.env < 1.0e-5 {
                    self.env = 0.0;
                    self.stage = 0;
                    self.active = false;
                    return 0.0;
                }
            }
            _ => {
                self.active = false;
                return 0.0;
            }
        }
        let dt = self.freq * (1.0 / SAMPLE_RATE as f32);
        let raw = match self.preset {
            0..=3 => {
                // FM tonal family
                let ratio = match self.preset {
                    0 => 2.0,
                    1 => 1.0,
                    2 => 0.5,
                    _ => 3.17,
                };
                let idx = (0.4 + 1.8 * self.bright) * self.env;
                let m = mx_sin01(self.mod_phase) * idx;
                self.mod_phase = (self.mod_phase + dt * ratio).fract();
                mx_sin01(self.phase + m * 0.159_154_94)
            }
            4..=9 => {
                // Sub / lead / pluck harmonic blend
                let s1 = mx_sin01(self.phase);
                let s2 = mx_sin01((self.phase * 2.0).fract()) * (0.35 * self.bright);
                let saw = self.phase * 2.0 - 1.0;
                let mix = if self.preset == 4 { 0.05 } else { 0.35 + 0.35 * self.bright };
                (s1 + s2) * (1.0 - mix) + saw * mix
            }
            10 => {
                // Kick pitch sweep
                let sweep = 1.0 + 2.2 * self.env * self.env * (0.5 + 0.5 * self.punch);
                self.phase = (self.phase + dt * sweep).fract();
                return mx_sin01(self.phase) * self.env * self.vel * 0.7;
            }
            _ => {
                // Percussion noise + body
                let n = self.next_noise();
                let body = mx_sin01(self.phase) * 0.35;
                n * 0.65 + body
            }
        };
        self.phase = (self.phase + dt).fract();
        raw * self.env * self.vel * 0.32
    }
}

struct RoutesState {
    left: f32,
    right: f32,
    ch_bus: Vec<Option<usize>>,
    ch_dly_off: Vec<usize>,
    ch_dly_len: Vec<usize>,
    ch_dly_pos: Vec<usize>,
    ch_dly_fb: Vec<f32>,
    ch_dly_mix: Vec<f32>,
    dly_buf: Vec<f32>,
    dly_lp_on: bool,
    dly_a1: f32,
    dly_a2: f32,
    dly_a3: f32,
    dly_ic1_l: f32,
    dly_ic2_l: f32,
    dly_ic1_r: f32,
    dly_ic2_r: f32,
    bus_l: Vec<f32>,
    bus_r: Vec<f32>,
    bus_parent: Vec<Option<usize>>,
    bus_flags: Vec<u32>,
    bus_gl: Vec<f32>,
    bus_gr: Vec<f32>,
    bus_thr: Vec<f32>,
    bus_slope: Vec<f32>,
    bus_lp_on: Vec<bool>,
    bus_a1: Vec<f32>,
    bus_a2: Vec<f32>,
    bus_a3: Vec<f32>,
    bus_ic1_l: Vec<f32>,
    bus_ic2_l: Vec<f32>,
    bus_ic1_r: Vec<f32>,
    bus_ic2_r: Vec<f32>,
    bus_drive: Vec<f32>,
    bus_drv_pre: Vec<f32>,
    bus_drv_inv: Vec<f32>,
    bus_comp_gr: Vec<f32>,
}

impl RoutesState {
    fn new(plan: &Hmp2Plan) -> Self {
        let mut ch_bus = Vec::with_capacity(plan.channels.len());
        let mut ch_dly_off = Vec::with_capacity(plan.channels.len());
        let mut ch_dly_len = Vec::with_capacity(plan.channels.len());
        let mut ch_dly_pos = Vec::with_capacity(plan.channels.len());
        let mut ch_dly_fb = Vec::with_capacity(plan.channels.len());
        let mut ch_dly_mix = Vec::with_capacity(plan.channels.len());
        let mut pool_len = 0usize;
        for c in &plan.channels {
            let dlen = if plan.version == 2 && c.delay_sec > 0.0 && c.delay_mix > 0.0 {
                ((c.delay_sec * SAMPLE_RATE as f32 + 0.5) as usize).min(96_000)
            } else {
                0
            };
            ch_bus.push(c.bus);
            ch_dly_off.push(pool_len);
            ch_dly_len.push(dlen);
            ch_dly_pos.push(0);
            ch_dly_fb.push(c.delay_fb);
            ch_dly_mix.push(c.delay_mix);
            pool_len += dlen;
        }
        let dly_lp_on = plan.version == 2 && plan.fx.dly_cutoff_hz.is_finite() && plan.fx.dly_cutoff_hz > 0.0;
        let (dly_a1, dly_a2, dly_a3) = if dly_lp_on {
            let g = mx_svf_g(clamp_f(plan.fx.dly_cutoff_hz, 20.0, 18_000.0));
            let a1 = 1.0 / (1.0 + g * (g + std::f32::consts::SQRT_2));
            let a2 = g * a1;
            (a1, a2, g * a2)
        } else {
            (1.0, 0.0, 0.0)
        };
        let nb = plan.buses.len();
        let mut bus_parent = Vec::with_capacity(nb);
        let mut bus_flags = Vec::with_capacity(nb);
        let mut bus_gl = Vec::with_capacity(nb);
        let mut bus_gr = Vec::with_capacity(nb);
        let mut bus_thr = Vec::with_capacity(nb);
        let mut bus_slope = Vec::with_capacity(nb);
        let mut bus_lp_on = Vec::with_capacity(nb);
        let mut bus_a1 = Vec::with_capacity(nb);
        let mut bus_a2 = Vec::with_capacity(nb);
        let mut bus_a3 = Vec::with_capacity(nb);
        let mut bus_drive = Vec::with_capacity(nb);
        let mut bus_drv_pre = Vec::with_capacity(nb);
        let mut bus_drv_inv = Vec::with_capacity(nb);
        for b in &plan.buses {
            let gl = b.gain * if b.pan > 0.0 { 1.0 - b.pan } else { 1.0 };
            let gr = b.gain * if b.pan < 0.0 { 1.0 + b.pan } else { 1.0 };
            let lp_on = b.lowpass_hz.is_finite() && b.lowpass_hz > 0.0;
            let (a1, a2, a3) = if lp_on {
                let g = mx_svf_g(clamp_f(b.lowpass_hz, 20.0, 18_000.0));
                let a1 = 1.0 / (1.0 + g * (g + std::f32::consts::SQRT_2));
                let a2 = g * a1;
                (a1, a2, g * a2)
            } else {
                (1.0, 0.0, 0.0)
            };
            let pre = 1.0 + 3.5 * b.drive;
            let norm = mx_tanh7(pre);
            let inv = if norm > 1.0e-5 { 1.0 / norm } else { 1.0 };
            bus_parent.push(b.parent);
            bus_flags.push(b.flags);
            bus_gl.push(gl);
            bus_gr.push(gr);
            bus_thr.push(b.comp_thresh_db);
            bus_slope.push(1.0 - 1.0 / b.comp_ratio);
            bus_lp_on.push(lp_on);
            bus_a1.push(a1);
            bus_a2.push(a2);
            bus_a3.push(a3);
            bus_drive.push(b.drive);
            bus_drv_pre.push(pre);
            bus_drv_inv.push(inv);
        }
        Self {
            left: 0.0,
            right: 0.0,
            ch_bus,
            ch_dly_off,
            ch_dly_len,
            ch_dly_pos,
            ch_dly_fb,
            ch_dly_mix,
            dly_buf: vec![0.0f32; pool_len],
            dly_lp_on,
            dly_a1,
            dly_a2,
            dly_a3,
            dly_ic1_l: 0.0,
            dly_ic2_l: 0.0,
            dly_ic1_r: 0.0,
            dly_ic2_r: 0.0,
            bus_l: vec![0.0f32; nb],
            bus_r: vec![0.0f32; nb],
            bus_parent,
            bus_flags,
            bus_gl,
            bus_gr,
            bus_thr,
            bus_slope,
            bus_lp_on,
            bus_a1,
            bus_a2,
            bus_a3,
            bus_ic1_l: vec![0.0f32; nb],
            bus_ic2_l: vec![0.0f32; nb],
            bus_ic1_r: vec![0.0f32; nb],
            bus_ic2_r: vec![0.0f32; nb],
            bus_drive,
            bus_drv_pre,
            bus_drv_inv,
            bus_comp_gr: vec![0.0f32; nb],
        }
    }

    fn begin(&mut self) {
        self.left = 0.0;
        self.right = 0.0;
        self.bus_l.fill(0.0);
        self.bus_r.fill(0.0);
    }

    fn channel(&mut self, ch: usize, x: f32) -> f32 {
        let s = if x.is_finite() { x } else { 0.0 };
        let dlen = self.ch_dly_len[ch];
        if dlen == 0 {
            return s;
        }
        let idx = self.ch_dly_off[ch] + self.ch_dly_pos[ch];
        let tap = self.dly_buf[idx];
        self.dly_buf[idx] = clamp_f(denorm(s + tap * self.ch_dly_fb[ch]), -32.0, 32.0);
        self.ch_dly_pos[ch] += 1;
        if self.ch_dly_pos[ch] >= dlen {
            self.ch_dly_pos[ch] = 0;
        }
        s + tap * self.ch_dly_mix[ch]
    }

    fn route(&mut self, ch: usize, l: f32, r: f32) {
        if let Some(bi) = self.ch_bus[ch] {
            self.bus_l[bi] += l;
            self.bus_r[bi] += r;
        } else {
            self.left += l;
            self.right += r;
        }
    }

    fn filter_delay(&mut self, l: f32, r: f32) -> (f32, f32) {
        if !self.dly_lp_on {
            return (l, r);
        }
        let sl = if l.is_finite() { l } else { 0.0 };
        let sr = if r.is_finite() { r } else { 0.0 };
        let v3l = sl - self.dly_ic2_l;
        let v1l = self.dly_a1 * self.dly_ic1_l + self.dly_a2 * v3l;
        let v2l = self.dly_ic2_l + self.dly_a2 * self.dly_ic1_l + self.dly_a3 * v3l;
        self.dly_ic1_l = clamp_f(denorm(2.0 * v1l - self.dly_ic1_l), -32.0, 32.0);
        self.dly_ic2_l = clamp_f(denorm(2.0 * v2l - self.dly_ic2_l), -32.0, 32.0);
        let v3r = sr - self.dly_ic2_r;
        let v1r = self.dly_a1 * self.dly_ic1_r + self.dly_a2 * v3r;
        let v2r = self.dly_ic2_r + self.dly_a2 * self.dly_ic1_r + self.dly_a3 * v3r;
        self.dly_ic1_r = clamp_f(denorm(2.0 * v1r - self.dly_ic1_r), -32.0, 32.0);
        self.dly_ic2_r = clamp_f(denorm(2.0 * v2r - self.dly_ic2_r), -32.0, 32.0);
        (v2l, v2r)
    }

    fn finish(&mut self) {
        for bi in 0..self.bus_l.len() {
            let mut bl = self.bus_l[bi];
            let mut br = self.bus_r[bi];
            if self.bus_lp_on[bi] {
                let (a1, a2, a3) = (self.bus_a1[bi], self.bus_a2[bi], self.bus_a3[bi]);
                let v3l = bl - self.bus_ic2_l[bi];
                let v1l = a1 * self.bus_ic1_l[bi] + a2 * v3l;
                let v2l = self.bus_ic2_l[bi] + a2 * self.bus_ic1_l[bi] + a3 * v3l;
                self.bus_ic1_l[bi] = clamp_f(denorm(2.0 * v1l - self.bus_ic1_l[bi]), -32.0, 32.0);
                self.bus_ic2_l[bi] = clamp_f(denorm(2.0 * v2l - self.bus_ic2_l[bi]), -32.0, 32.0);
                bl = v2l;
                let v3r = br - self.bus_ic2_r[bi];
                let v1r = a1 * self.bus_ic1_r[bi] + a2 * v3r;
                let v2r = self.bus_ic2_r[bi] + a2 * self.bus_ic1_r[bi] + a3 * v3r;
                self.bus_ic1_r[bi] = clamp_f(denorm(2.0 * v1r - self.bus_ic1_r[bi]), -32.0, 32.0);
                self.bus_ic2_r[bi] = clamp_f(denorm(2.0 * v2r - self.bus_ic2_r[bi]), -32.0, 32.0);
                br = v2r;
            }
            let dr = self.bus_drive[bi];
            if dr > 0.0 {
                let wl = mx_tanh7(bl * self.bus_drv_pre[bi]) * self.bus_drv_inv[bi];
                let wr = mx_tanh7(br * self.bus_drv_pre[bi]) * self.bus_drv_inv[bi];
                bl += dr * (wl - bl);
                br += dr * (wr - br);
            }
            if (self.bus_flags[bi] & 1) != 0 {
                let env = (0.5 * (bl * bl + br * br) + 1.0e-12).sqrt();
                let db = env.log2() * 6.020_599_91;
                let over = db - self.bus_thr[bi];
                let target_gr = if over <= -3.0 {
                    0.0
                } else if over >= 3.0 {
                    -over * self.bus_slope[bi]
                } else {
                    let u = over + 3.0;
                    -self.bus_slope[bi] * (u * u) * (1.0 / 12.0)
                };
                let cur = self.bus_comp_gr[bi];
                let ball = if target_gr < cur { 0.997_918_8 } else { 0.999_826_4 };
                let next = denorm(target_gr + ball * (cur - target_gr));
                self.bus_comp_gr[bi] = next;
                let g = (next * (1.0 / 6.020_599_91)).exp2();
                bl *= g;
                br *= g;
            }
            bl *= self.bus_gl[bi];
            br *= self.bus_gr[bi];
            if let Some(pu) = self.bus_parent[bi] {
                self.bus_l[pu] += bl;
                self.bus_r[pu] += br;
            } else {
                self.left += bl;
                self.right += br;
            }
        }
    }

    fn heap_bytes(&self) -> usize {
        self.ch_bus.capacity() * size_of::<Option<usize>>()
            + (self.ch_dly_off.capacity() + self.ch_dly_len.capacity() + self.ch_dly_pos.capacity())
                * size_of::<usize>()
            + (self.ch_dly_fb.capacity() + self.ch_dly_mix.capacity() + self.dly_buf.capacity())
                * size_of::<f32>()
            + self.bus_parent.capacity() * size_of::<Option<usize>>()
            + self.bus_flags.capacity() * size_of::<u32>()
            + self.bus_lp_on.capacity()
            + (self.bus_l.capacity()
                + self.bus_r.capacity()
                + self.bus_gl.capacity()
                + self.bus_gr.capacity()
                + self.bus_thr.capacity()
                + self.bus_slope.capacity()
                + self.bus_a1.capacity()
                + self.bus_a2.capacity()
                + self.bus_a3.capacity()
                + self.bus_ic1_l.capacity()
                + self.bus_ic2_l.capacity()
                + self.bus_ic1_r.capacity()
                + self.bus_ic2_r.capacity()
                + self.bus_drive.capacity()
                + self.bus_drv_pre.capacity()
                + self.bus_drv_inv.capacity()
                + self.bus_comp_gr.capacity())
                * size_of::<f32>()
    }
}

struct MixerState {
    routes: RoutesState,
    left: f32,
    right: f32,
    rev_in_l: f32,
    rev_in_r: f32,
    dly_in_l: f32,
    dly_in_r: f32,
    cho_in_l: f32,
    cho_in_r: f32,
    chorus_return: f32,
    ch_ic1: Vec<f32>,
    ch_ic2: Vec<f32>,
    ch_a1: Vec<f32>,
    ch_a2: Vec<f32>,
    ch_a3: Vec<f32>,
    ch_last_fc: Vec<f32>,
    ch_last_q: Vec<f32>,
    rev_pre_l: Vec<f32>,
    rev_pre_r: Vec<f32>,
    rev_pre_pos: usize,
    rev_pre_samples: usize,
    rev_diff: Vec<f32>,
    rev_diff_pos: usize,
    rev_tank: Vec<f32>,
    rev_pos: usize,
    rev_lp: [f32; 8],
    rev_g: [f32; 8],
    rev_last_decay: f32,
    dly_l: Vec<f32>,
    dly_r: Vec<f32>,
    dly_pos: usize,
    dly_time_sm: f32,
    dly_lp_l: f32,
    dly_lp_r: f32,
    cho_l: Vec<f32>,
    cho_r: Vec<f32>,
    cho_pos: usize,
    cho_phase: f32,
    comp_x1_l: f32,
    comp_x1_r: f32,
    comp_hp_l: f32,
    comp_hp_r: f32,
    comp_gr_db: f32,
}

impl MixerState {
    fn compute_rev_g(decay: f32) -> [f32; 8] {
        let lens = [1117.0f32, 1361.0, 1609.0, 1877.0, 2143.0, 2411.0, 2699.0, 2971.0];
        let rk = -9.965_784_28 / (48_000.0 * decay);
        let mut out = [0.0f32; 8];
        for (dst, len) in out.iter_mut().zip(lens) {
            *dst = clamp_f((rk * len).exp2(), 0.0, 0.995);
        }
        out
    }

    fn new(plan: &Hmp2Plan) -> Self {
        let n_ch = plan.channels.len();
        let pd_s = ((plan.fx.rev_predelay_ms * 48.0) as usize).min(7200);
        Self {
            routes: RoutesState::new(plan),
            left: 0.0,
            right: 0.0,
            rev_in_l: 0.0,
            rev_in_r: 0.0,
            dly_in_l: 0.0,
            dly_in_r: 0.0,
            cho_in_l: 0.0,
            cho_in_r: 0.0,
            chorus_return: plan.fx.cho_return,
            ch_ic1: vec![0.0; n_ch],
            ch_ic2: vec![0.0; n_ch],
            ch_a1: vec![1.0; n_ch],
            ch_a2: vec![0.0; n_ch],
            ch_a3: vec![0.0; n_ch],
            ch_last_fc: vec![-1.0; n_ch],
            ch_last_q: vec![-1.0; n_ch],
            rev_pre_l: vec![0.0; REV_PRE_LEN],
            rev_pre_r: vec![0.0; REV_PRE_LEN],
            rev_pre_pos: 0,
            rev_pre_samples: pd_s,
            rev_diff: vec![0.0; REV_DIFF_LEN],
            rev_diff_pos: 0,
            rev_tank: vec![0.0; REV_TANK_LEN],
            rev_pos: 0,
            rev_lp: [0.0; 8],
            rev_g: Self::compute_rev_g(plan.fx.rev_decay),
            rev_last_decay: plan.fx.rev_decay,
            dly_l: vec![0.0; DLY_LEN],
            dly_r: vec![0.0; DLY_LEN],
            dly_pos: 0,
            dly_time_sm: plan.fx.dly_ms * 48.0,
            dly_lp_l: 0.0,
            dly_lp_r: 0.0,
            cho_l: vec![0.0; CHO_LEN],
            cho_r: vec![0.0; CHO_LEN],
            cho_pos: 0,
            cho_phase: 0.0,
            comp_x1_l: 0.0,
            comp_x1_r: 0.0,
            comp_hp_l: 0.0,
            comp_hp_r: 0.0,
            comp_gr_db: 0.0,
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn channel(
        &mut self,
        ch: usize,
        sample: f32,
        gain: f32,
        pan: f32,
        bright: f32,
        drive: f32,
        punch: f32,
        space: f32,
        cutoff: f32,
        res: f32,
        rev: f32,
        delay: f32,
        chorus: f32,
        cf: u16,
    ) {
        let mut x = if sample.is_finite() { clamp_f(sample, -8.0, 8.0) } else { 0.0 };
        let br = clamp_f(bright, 0.0, 1.0);
        let pu = clamp_f(punch, 0.0, 1.0);
        if cf & 4 != 0 {
            let base_fc = if cutoff > 0.0 {
                cutoff * ((br - 0.5) * 1.5).exp2()
            } else {
                180.0 * (br * 6.3).exp2()
            };
            let fc = clamp_f(base_fc, 20.0, 18_000.0);
            let r_norm = if res >= 0.0 { clamp_f(res, 0.0, 1.0) } else { 0.18 + 0.14 * pu };
            let q = clamp_f(0.5 + 7.5 * r_norm * r_norm, 0.5, 8.0);
            if (fc - self.ch_last_fc[ch]).abs() > 0.5 || (q - self.ch_last_q[ch]).abs() > 0.002 {
                let g = mx_svf_g(fc);
                let a1 = 1.0 / (1.0 + g * (g + 1.0 / q));
                let a2 = g * a1;
                self.ch_a1[ch] = a1;
                self.ch_a2[ch] = a2;
                self.ch_a3[ch] = g * a2;
                self.ch_last_fc[ch] = fc;
                self.ch_last_q[ch] = q;
            }
            let ic1 = self.ch_ic1[ch];
            let ic2 = self.ch_ic2[ch];
            let v3 = x - ic2;
            let v1 = self.ch_a1[ch] * ic1 + self.ch_a2[ch] * v3;
            let v2 = ic2 + self.ch_a2[ch] * ic1 + self.ch_a3[ch] * v3;
            self.ch_ic1[ch] = clamp_f(denorm(2.0 * v1 - ic1), -32.0, 32.0);
            self.ch_ic2[ch] = clamp_f(denorm(2.0 * v2 - ic2), -32.0, 32.0);
            x = if cf & 16 != 0 {
                x - v2 - v1 / q
            } else if cf & 32 != 0 {
                v1
            } else {
                v2
            };
        }
        if cf & 8 != 0 {
            let dr = clamp_f(drive, 0.0, 1.0);
            if dr > 0.0 {
                let pre = 1.0 + 3.5 * dr * (0.85 + 0.30 * pu);
                let norm = mx_tanh7(pre);
                let wet = if norm > 1.0e-5 { mx_tanh7(x * pre) / norm } else { x };
                x += dr * (wet - x);
            }
        }
        x = self.routes.channel(ch, x);
        let ch_gain = clamp_f(gain, 0.0, 2.0);
        let p_norm = (clamp_f(pan, -1.0, 1.0) + 1.0) * 0.125;
        let xl = x * ch_gain * mx_cos01(p_norm);
        let xr = x * ch_gain * mx_sin01(p_norm);
        self.routes.route(ch, xl, xr);
        let sp_scale = 0.3 + 1.4 * clamp_f(space, 0.0, 1.0);
        let sr = clamp_f(rev * sp_scale, 0.0, 1.0);
        let sd = clamp_f(delay * sp_scale, 0.0, 1.0);
        let sc = clamp_f(chorus * sp_scale, 0.0, 1.0);
        self.rev_in_l += xl * sr;
        self.rev_in_r += xr * sr;
        self.dly_in_l += xl * sd;
        self.dly_in_r += xr * sd;
        self.cho_in_l += xl * sc;
        self.cho_in_r += xr * sc;
    }

    #[allow(clippy::too_many_arguments)]
    fn finish(
        &mut self,
        decay: f32,
        damp: f32,
        feedback: f32,
        delay_ms: f32,
        chorus_rate: f32,
        chorus_depth: f32,
        chorus_mix: f32,
        reverb_return: f32,
        delay_return: f32,
    ) {
        let d_sec = clamp_f(decay, 0.2, 8.0);
        if (d_sec - self.rev_last_decay).abs() > 1.0e-4 {
            self.rev_g = Self::compute_rev_g(d_sec);
            self.rev_last_decay = d_sec;
        }
        let mut dl = self.rev_in_l;
        let mut dr = self.rev_in_r;
        if self.rev_pre_samples > 0 {
            let pp = self.rev_pre_pos;
            let pr = (pp + REV_PRE_LEN - self.rev_pre_samples) & (REV_PRE_LEN - 1);
            dl = self.rev_pre_l[pr];
            dr = self.rev_pre_r[pr];
            self.rev_pre_l[pp] = self.rev_in_l;
            self.rev_pre_r[pp] = self.rev_in_r;
            self.rev_pre_pos = (pp + 1) & (REV_PRE_LEN - 1);
        }
        let dp = self.rev_diff_pos;
        let taps = [(0usize, 142usize), (512, 277), (1024, 163), (1536, 311)];
        for (idx, &(base, d)) in taps.iter().enumerate() {
            let ap = self.rev_diff[base + ((dp + 512 - d) & 511)];
            let sig = if idx < 2 { dl } else { dr };
            let av = sig - 0.625 * ap;
            self.rev_diff[base + dp] = av;
            let out = ap + 0.625 * av;
            if idx < 2 {
                dl = out;
            } else {
                dr = out;
            }
        }
        self.rev_diff_pos = (dp + 1) & 511;

        let rp = self.rev_pos;
        let damp_a = 0.05 + 0.72 * clamp_f(damp, 0.0, 1.0);
        let damp_b = 1.0 - damp_a;
        let rlens = [1117usize, 1361, 1609, 1877, 2143, 2411, 2699, 2971];
        let mut r = [0.0f32; 8];
        let mut y = [0.0f32; 8];
        for i in 0..8 {
            r[i] = self.rev_tank[i * REV_TANK_SEG + ((rp + REV_TANK_SEG - rlens[i]) & (REV_TANK_SEG - 1))];
            let s = denorm(damp_b * r[i] + damp_a * self.rev_lp[i]);
            self.rev_lp[i] = s;
            y[i] = s * self.rev_g[i];
        }
        let hk: f32 = y.iter().sum::<f32>() * 0.25;
        let inj_l = dl * 0.353_553_39;
        let inj_r = dr * 0.353_553_39;
        let inj = [inj_l, inj_r, -inj_l, -inj_r, inj_l, inj_r, -inj_l, -inj_r];
        for i in 0..8 {
            self.rev_tank[i * REV_TANK_SEG + rp] = (y[i] - hk) + inj[i];
        }
        self.rev_pos = (rp + 1) & (REV_TANK_SEG - 1);
        let rev_l = (r[0] - r[2] + r[4] - r[6] + 0.5 * (r[1] - r[5])) * 0.36;
        let rev_r = (r[1] - r[3] + r[5] - r[7] + 0.5 * (r[0] - r[4])) * 0.36;

        // Stereo ping-pong delay
        let target_dly = clamp_f(delay_ms, 20.0, 1300.0) * 48.0;
        self.dly_time_sm += 0.002 * (target_dly - self.dly_time_sm);
        let dly_s = clamp_f(self.dly_time_sm, 960.0, 62_400.0);
        let dly_i = dly_s as usize;
        let dly_f = dly_s - dly_i as f32;
        let dw = self.dly_pos;
        let dr1 = (dw + DLY_LEN - dly_i) & (DLY_LEN - 1);
        let dr0 = (dr1 + 1) & (DLY_LEN - 1);
        let dr2 = (dr1 + DLY_LEN - 1) & (DLY_LEN - 1);
        let dr3 = (dr1 + DLY_LEN - 2) & (DLY_LEN - 1);
        let tap_l = mx_hermite4(self.dly_l[dr0], self.dly_l[dr1], self.dly_l[dr2], self.dly_l[dr3], dly_f);
        let tap_r = mx_hermite4(self.dly_r[dr0], self.dly_r[dr1], self.dly_r[dr2], self.dly_r[dr3], dly_f);
        self.dly_lp_l = denorm(self.dly_lp_l + 0.55 * (tap_l - self.dly_lp_l));
        self.dly_lp_r = denorm(self.dly_lp_r + 0.55 * (tap_r - self.dly_lp_r));
        let fb = clamp_f(feedback, 0.0, 0.82);
        let (fl, fr) = self.routes.filter_delay(self.dly_in_l, self.dly_in_r);
        self.dly_l[dw] = (fl + fr) * 0.707_106_78 + self.dly_lp_r * fb;
        self.dly_r[dw] = self.dly_lp_l * fb;
        self.dly_pos = (dw + 1) & (DLY_LEN - 1);

        // Stereo 3-phase ensemble chorus
        let cw = self.cho_pos;
        let cp = self.cho_phase;
        let depth_s = 240.0 * clamp_f(chorus_depth, 0.0, 2.0);
        let read_cho = |buf: &[f32], offset: f32| -> f32 {
            let d = clamp_f(672.0 + depth_s * mx_sin01(cp + offset), 4.0, 2040.0);
            let ci = d as usize;
            let t = d - ci as f32;
            let q1 = (cw + CHO_LEN - ci) & (CHO_LEN - 1);
            mx_hermite4(
                buf[(q1 + 1) & (CHO_LEN - 1)],
                buf[q1],
                buf[(q1 + CHO_LEN - 1) & (CHO_LEN - 1)],
                buf[(q1 + CHO_LEN - 2) & (CHO_LEN - 1)],
                t,
            )
        };
        let cho_wl = read_cho(&self.cho_l, 0.0)
            + read_cho(&self.cho_l, 1.0 / 3.0)
            + read_cho(&self.cho_l, 2.0 / 3.0);
        let cho_wr = read_cho(&self.cho_r, 1.0 / 6.0)
            + read_cho(&self.cho_r, 0.5)
            + read_cho(&self.cho_r, 5.0 / 6.0);
        self.cho_l[cw] = self.cho_in_l;
        self.cho_r[cw] = self.cho_in_r;
        self.cho_pos = (cw + 1) & (CHO_LEN - 1);
        let mut next_cp = cp + clamp_f(chorus_rate, 0.05, 8.0) * (1.0 / 48_000.0);
        if next_cp >= 1.0 {
            next_cp -= 1.0;
        }
        self.cho_phase = next_cp;
        let c_mix = clamp_f(chorus_mix, 0.0, 1.0);
        let cho_out_l = self.cho_in_l * (1.0 - c_mix) + (cho_wl * (1.0 / 3.0)) * c_mix;
        let cho_out_r = self.cho_in_r * (1.0 - c_mix) + (cho_wr * (1.0 / 3.0)) * c_mix;

        let rev_ret = clamp_f(reverb_return, 0.0, 1.5);
        let dly_ret = clamp_f(delay_return, 0.0, 1.5);
        self.routes.finish();
        self.left = self.routes.left + rev_l * rev_ret + tap_l * dly_ret + cho_out_l * self.chorus_return;
        self.right = self.routes.right + rev_r * rev_ret + tap_r * dly_ret + cho_out_r * self.chorus_return;

        self.rev_in_l = 0.0;
        self.rev_in_r = 0.0;
        self.dly_in_l = 0.0;
        self.dly_in_r = 0.0;
        self.cho_in_l = 0.0;
        self.cho_in_r = 0.0;
    }

    fn master(&mut self, mg: f32, threshold: f32, ratio: f32, ceiling: f32, bypass_comp: bool) {
        let mg_c = clamp_f(mg, 0.0, 2.0);
        let mut out_l = self.left * mg_c;
        let mut out_r = self.right * mg_c;
        let sc_l = denorm(0.985_704 * (self.comp_hp_l + out_l - self.comp_x1_l));
        let sc_r = denorm(0.985_704 * (self.comp_hp_r + out_r - self.comp_x1_r));
        self.comp_x1_l = out_l;
        self.comp_x1_r = out_r;
        self.comp_hp_l = sc_l;
        self.comp_hp_r = sc_r;
        if !bypass_comp {
            let env = (0.5 * (sc_l * sc_l + sc_r * sc_r) + 1.0e-12).sqrt();
            let db = env.log2() * 6.020_599_91;
            let thr = clamp_f(threshold, -30.0, 0.0);
            let rat = clamp_f(ratio, 1.2, 12.0);
            let slope = 1.0 - 1.0 / rat;
            let over = db - thr;
            let target_gr = if over <= -3.0 {
                0.0
            } else if over >= 3.0 {
                -over * slope
            } else {
                let u = over + 3.0;
                -slope * (u * u) * (1.0 / 12.0)
            };
            let ball = if target_gr < self.comp_gr_db { 0.997_918_8 } else { 0.999_826_4 };
            self.comp_gr_db = denorm(target_gr + ball * (self.comp_gr_db - target_gr));
            let comp_g = (self.comp_gr_db * (1.0 / 6.020_599_91)).exp2();
            out_l *= comp_g;
            out_r *= comp_g;
        }
        self.left = mx_soft_limit(out_l, ceiling);
        self.right = mx_soft_limit(out_r, ceiling);
    }

    fn heap_bytes(&self) -> usize {
        self.routes.heap_bytes()
            + (self.ch_ic1.capacity()
                + self.ch_ic2.capacity()
                + self.ch_a1.capacity()
                + self.ch_a2.capacity()
                + self.ch_a3.capacity()
                + self.ch_last_fc.capacity()
                + self.ch_last_q.capacity()
                + self.rev_pre_l.capacity()
                + self.rev_pre_r.capacity()
                + self.rev_diff.capacity()
                + self.rev_tank.capacity()
                + self.dly_l.capacity()
                + self.dly_r.capacity()
                + self.cho_l.capacity()
                + self.cho_r.capacity())
                * size_of::<f32>()
    }
}

struct StatefulRenderer {
    plan: Hmp2Plan,
    total_frames: usize,
    frame: usize,
    event_cursor: usize,
    has_solo: bool,
    apply_fade: bool,
    voices: Vec<Voice>,
    lanes: LanesState,
    mixer: MixerState,
    key_prev: Vec<f32>,
    envelope: Vec<f32>,
    lfo: Vec<f32>,
    chan_sample: Vec<f32>,
}

impl StatefulRenderer {
    fn new(plan: Hmp2Plan, tail_frames: usize) -> Result<Self, StreamError> {
        let total_frames = plan
            .frames
            .checked_add(tail_frames)
            .ok_or_else(|| StreamError::Dsp("total_frames overflow".into()))?;
        let n_ch = plan.channels.len();
        let has_solo = plan.channels.iter().any(|c| c.flags & 2 != 0);
        let apply_fade = plan.flags & 1 != 0;
        let voices = vec![Voice::new(); INIT_VOICES];
        let lanes = LanesState::new(&plan);
        let mixer = MixerState::new(&plan);
        Ok(Self {
            plan,
            total_frames,
            frame: 0,
            event_cursor: 0,
            has_solo,
            apply_fade,
            voices,
            lanes,
            mixer,
            key_prev: vec![0.0; n_ch],
            envelope: vec![0.0; n_ch],
            lfo: vec![0.0; n_ch],
            chan_sample: vec![0.0; n_ch],
        })
    }

    fn total_frames(&self) -> usize {
        self.total_frames
    }

    fn state_heap_bytes(&self) -> usize {
        self.voices.capacity() * size_of::<Voice>()
            + self.lanes.heap_bytes()
            + self.mixer.heap_bytes()
            + (self.key_prev.capacity()
                + self.envelope.capacity()
                + self.lfo.capacity()
                + self.chan_sample.capacity())
                * size_of::<f32>()
    }

    fn allocate_voice(&mut self, ch: u16) -> usize {
        if let Some(idx) = self.voices.iter().position(|v| !v.active) {
            return idx;
        }
        if self.voices.len() < MAX_VOICES {
            self.voices.push(Voice::new());
            return self.voices.len() - 1;
        }
        // Steal oldest voice of the same channel, falling back to globally oldest.
        let mut best_same: Option<(usize, u64)> = None;
        let mut best_any = (0usize, self.voices[0].start_frame);
        for (i, v) in self.voices.iter().enumerate() {
            if v.start_frame < best_any.1 {
                best_any = (i, v.start_frame);
            }
            if v.ch == ch && best_same.is_none_or(|(_, sf)| v.start_frame < sf) {
                best_same = Some((i, v.start_frame));
            }
        }
        best_same.map(|(i, _)| i).unwrap_or(best_any.0)
    }

    fn render_block(&mut self, max_frames: usize, out: &mut [f32]) -> Result<usize, StreamError> {
        let remaining = self.total_frames.saturating_sub(self.frame);
        let count = remaining.min(max_frames).min(out.len() / 2);
        if count == 0 {
            return Ok(0);
        }
        let fade_len = self.total_frames.min(FADE_FRAMES);
        let fade_start = self.total_frames - fade_len;
        let n_ch = self.plan.channels.len();

        for i in 0..count {
            let f = self.frame;
            let f_u64 = f as u64;
            if f < self.plan.frames {
                self.lanes.advance(&self.plan.autos, f_u64);
            }
            self.mixer.routes.begin();
            for ci in 0..n_ch {
                self.key_prev[ci] = self.chan_sample[ci];
                self.chan_sample[ci] = 0.0;
            }
            while self.event_cursor < self.plan.events.len()
                && self.plan.events[self.event_cursor].frame == f_u64
            {
                let ev = self.plan.events[self.event_cursor];
                self.event_cursor += 1;
                let ch = ev.channel as usize;
                let cf = self.plan.channels[ch].flags;
                let audible = (cf & 1 == 0) && (!self.has_solo || cf & 2 != 0);
                if audible {
                    let slot = self.allocate_voice(ev.channel);
                    let c = &self.plan.channels[ch];
                    let preset = if ev.preset_override == u16::MAX {
                        c.preset
                    } else {
                        ev.preset_override
                    };
                    let basef = if ev.freq > 0.0 {
                        ev.freq
                    } else if preset == 10 {
                        49.0
                    } else {
                        440.0
                    };
                    let freq = basef * (c.tune / 12.0).exp2();
                    let bright = self.lanes.value(ev.channel, 4, c.brightness);
                    let punch = self.lanes.value(ev.channel, 6, c.punch);
                    let (a, d, s, r) = (c.attack, c.decay, c.sustain, c.release);
                    let seed = if ev.seed == 0 {
                        (self.event_cursor as u32) ^ ((f as u32) << 5) ^ ((ch as u32) << 24)
                    } else {
                        ev.seed
                    };
                    self.voices[slot].trigger(
                        preset,
                        freq,
                        ev.gain,
                        seed,
                        bright,
                        punch,
                        a,
                        d,
                        s,
                        r,
                        f_u64,
                        ev.frame + ev.length,
                        ev.channel,
                    );
                }
            }
            for v in &mut self.voices {
                if v.active {
                    if !v.released && f_u64 >= v.gate_end {
                        v.release();
                    }
                    self.chan_sample[v.ch as usize] += v.step();
                }
            }
            for ci in 0..n_ch {
                let c = &self.plan.channels[ci];
                let audible = (c.flags & 1 == 0) && (!self.has_solo || c.flags & 2 != 0);
                if !audible {
                    continue;
                }
                let ch_u16 = ci as u16;
                let mut gain = self.lanes.value(ch_u16, 0, c.gain);
                let mut pan = self.lanes.value(ch_u16, 1, c.pan);
                if c.flags & 64 != 0 {
                    let level = clamp_f(self.key_prev[c.sc_key].abs() * 4.0, 0.0, 1.0);
                    let coeff = if level > self.envelope[ci] { 0.005_195 } else { c.sc_release };
                    self.envelope[ci] += (level - self.envelope[ci]) * coeff;
                    gain *= 1.0 - self.envelope[ci] * c.sc_amount;
                }
                if c.flags & 128 != 0 {
                    pan += mx_sin01(self.lfo[ci]) * c.ap_depth;
                    self.lfo[ci] += c.ap_rate_hz / SAMPLE_RATE as f32;
                    if self.lfo[ci] >= 1.0 {
                        self.lfo[ci] -= 1.0;
                    }
                }
                let cutoff = self.lanes.value(ch_u16, 2, c.cutoff);
                let res = self.lanes.value(ch_u16, 3, c.resonance);
                let bright = self.lanes.value(ch_u16, 4, c.brightness);
                let space = self.lanes.value(ch_u16, 5, c.space);
                let punch = self.lanes.value(ch_u16, 6, c.punch);
                let drive = self.lanes.value(ch_u16, 7, c.drive);
                let rev = self.lanes.value(ch_u16, 8, c.sends[0]);
                let dly = self.lanes.value(ch_u16, 9, c.sends[1]);
                let cho = self.lanes.value(ch_u16, 10, c.sends[2]);
                self.mixer.channel(
                    ci,
                    self.chan_sample[ci],
                    gain,
                    pan,
                    bright,
                    drive,
                    punch,
                    space,
                    cutoff,
                    res,
                    rev,
                    dly,
                    cho,
                    c.flags,
                );
            }
            let fx = self.plan.fx;
            let decay = self.lanes.value(u16::MAX, 15, fx.rev_decay);
            let feedback = self.lanes.value(u16::MAX, 17, fx.dly_feedback);
            let delay_ms = self.lanes.value(u16::MAX, 16, fx.dly_ms);
            let chorus_depth = self.lanes.value(u16::MAX, 18, fx.cho_depth);
            let chorus_mix = self.lanes.value(u16::MAX, 14, fx.cho_mix);
            let reverb_return = self.lanes.value(u16::MAX, 12, fx.rev_return);
            let delay_return = self.lanes.value(u16::MAX, 13, fx.dly_return);
            self.mixer.finish(
                decay,
                fx.rev_damp,
                feedback,
                delay_ms,
                fx.cho_rate,
                chorus_depth,
                chorus_mix,
                reverb_return,
                delay_return,
            );
            let mg = self.lanes.value(u16::MAX, 11, fx.master_gain);
            self.mixer.master(
                mg,
                fx.comp_thresh_db,
                fx.comp_ratio,
                fx.ceiling,
                self.plan.flags & 2 != 0,
            );
            let mut l = self.mixer.left;
            let mut r = self.mixer.right;
            if self.apply_fade && f >= fade_start && fade_len > 0 {
                let g = (fade_len - (f - fade_start) - 1) as f32 / fade_len as f32;
                l *= g;
                r *= g;
            }
            if !l.is_finite() || !r.is_finite() {
                return Err(StreamError::Dsp(format!("non-finite sample at frame {f}")));
            }
            out[i * 2] = l;
            out[i * 2 + 1] = r;
            self.frame += 1;
        }
        Ok(count)
    }
}

// ============================================================================
// Atomic streaming stereo PCM16LE WAV writer with cancellation
// ============================================================================

struct TempFileGuard {
    path: PathBuf,
    armed: bool,
}

impl Drop for TempFileGuard {
    fn drop(&mut self) {
        if self.armed {
            let _ = fs::remove_file(&self.path);
        }
    }
}

struct StreamingWavWriter {
    dest: PathBuf,
    guard: TempFileGuard,
    writer: BufWriter<File>,
    frames_written: u64,
    scratch: Vec<u8>,
}

impl StreamingWavWriter {
    fn create(dest: &Path, sr: u32) -> Result<Self, StreamError> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let dir = dest
            .parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new("."));
        fs::create_dir_all(dir)
            .map_err(|e| StreamError::Io(format!("create dir {}: {e}", dir.display())))?;
        let temp = dir.join(format!(
            ".hem-stream-{}-{}.tmp",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        let file = File::create_new(&temp)
            .map_err(|e| StreamError::Io(format!("create temp {}: {e}", temp.display())))?;
        let guard = TempFileGuard {
            path: temp,
            armed: true,
        };
        let mut writer = BufWriter::with_capacity(WAV_IO_BUF_BYTES, file);
        let byte_rate = sr * 4;
        let mut hdr = [0u8; 44];
        hdr[0..4].copy_from_slice(b"RIFF");
        hdr[4..8].copy_from_slice(&36u32.to_le_bytes());
        hdr[8..12].copy_from_slice(b"WAVE");
        hdr[12..16].copy_from_slice(b"fmt ");
        hdr[16..20].copy_from_slice(&16u32.to_le_bytes());
        hdr[20..22].copy_from_slice(&1u16.to_le_bytes());
        hdr[22..24].copy_from_slice(&2u16.to_le_bytes());
        hdr[24..28].copy_from_slice(&sr.to_le_bytes());
        hdr[28..32].copy_from_slice(&byte_rate.to_le_bytes());
        hdr[32..34].copy_from_slice(&4u16.to_le_bytes());
        hdr[34..36].copy_from_slice(&16u16.to_le_bytes());
        hdr[36..40].copy_from_slice(b"data");
        hdr[40..44].copy_from_slice(&0u32.to_le_bytes());
        writer
            .write_all(&hdr)
            .map_err(|e| StreamError::Io(format!("write WAV header: {e}")))?;
        Ok(Self {
            dest: dest.to_path_buf(),
            guard,
            writer,
            frames_written: 0,
            scratch: vec![0u8; PCM16_SCRATCH_FRAMES * 4],
        })
    }

    fn write_interleaved_f32(&mut self, samples: &[f32]) -> Result<(), StreamError> {
        if !samples.len().is_multiple_of(2) {
            return Err(StreamError::Io("expected stereo interleaved samples".into()));
        }
        let add_frames = (samples.len() / 2) as u64;
        let next_frames = self
            .frames_written
            .checked_add(add_frames)
            .ok_or_else(|| StreamError::Io("frame count overflow".into()))?;
        let next_data = next_frames
            .checked_mul(4)
            .filter(|&n| n <= (u32::MAX - 36) as u64)
            .ok_or_else(|| StreamError::Io("WAV exceeds RIFF32 capacity".into()))?;
        let _ = next_data;
        let max_samples = self.scratch.len() / 2;
        for chunk in samples.chunks(max_samples) {
            for (dst, &v) in self.scratch.chunks_exact_mut(2).zip(chunk) {
                if !v.is_finite() {
                    return Err(StreamError::Dsp("non-finite sample in WAV encoder".into()));
                }
                let q = (v.clamp(-1.0, 1.0) * 32_767.0).round() as i16;
                dst.copy_from_slice(&q.to_le_bytes());
            }
            self.writer
                .write_all(&self.scratch[..chunk.len() * 2])
                .map_err(|e| StreamError::Io(format!("write WAV data: {e}")))?;
        }
        self.frames_written = next_frames;
        Ok(())
    }

    fn finish(mut self) -> Result<u64, StreamError> {
        let data_len = u32::try_from(self.frames_written)
            .ok()
            .and_then(|f| f.checked_mul(4))
            .filter(|&n| n <= u32::MAX - 36)
            .ok_or_else(|| StreamError::Io("WAV exceeds RIFF32 capacity".into()))?;
        let riff_len = 36 + data_len;
        self.writer
            .seek(SeekFrom::Start(4))
            .map_err(|e| StreamError::Io(format!("seek RIFF size: {e}")))?;
        self.writer
            .write_all(&riff_len.to_le_bytes())
            .map_err(|e| StreamError::Io(format!("patch RIFF size: {e}")))?;
        self.writer
            .seek(SeekFrom::Start(40))
            .map_err(|e| StreamError::Io(format!("seek data size: {e}")))?;
        self.writer
            .write_all(&data_len.to_le_bytes())
            .map_err(|e| StreamError::Io(format!("patch data size: {e}")))?;
        self.writer
            .flush()
            .map_err(|e| StreamError::Io(format!("flush WAV: {e}")))?;
        self.writer.get_ref().sync_all()
            .map_err(|e| StreamError::Io(format!("sync WAV: {e}")))?;
        drop(self.writer);
        fs::rename(&self.guard.path, &self.dest).map_err(|e| {
            StreamError::Io(format!(
                "atomic rename {} -> {}: {e}",
                self.guard.path.display(),
                self.dest.display()
            ))
        })?;
        self.guard.armed = false;
        Ok(self.frames_written)
    }

    fn scratch_bytes(&self) -> usize {
        self.scratch.capacity() + WAV_IO_BUF_BYTES
    }
}

// ============================================================================
// Memory instrumentation (/proc/self/status on Linux)
// ============================================================================

#[derive(Clone, Copy, Debug)]
struct ProcMem {
    vm_rss_kib: Option<u64>,
    vm_hwm_kib: Option<u64>,
}

fn read_proc_mem() -> ProcMem {
    let Ok(text) = fs::read_to_string("/proc/self/status") else {
        return ProcMem {
            vm_rss_kib: None,
            vm_hwm_kib: None,
        };
    };
    let parse_kib = |key: &str| -> Option<u64> {
        text.lines()
            .find_map(|line| line.strip_prefix(key))
            .and_then(|rest| rest.split_whitespace().next())
            .and_then(|num| num.parse::<u64>().ok())
    };
    ProcMem {
        vm_rss_kib: parse_kib("VmRSS:"),
        vm_hwm_kib: parse_kib("VmHWM:"),
    }
}

struct TempDir {
    path: PathBuf,
}

impl TempDir {
    fn new(prefix: &str) -> Result<Self, StreamError> {
        let base = env::temp_dir();
        let pid = std::process::id();
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        for attempt in 0..256u32 {
            let p = base.join(format!("{prefix}{pid}-{nanos}-{attempt}"));
            match fs::create_dir(&p) {
                Ok(()) => return Ok(Self { path: p }),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(StreamError::Io(format!("create temp dir: {e}"))),
            }
        }
        Err(StreamError::Io("exhausted temp dir attempts".into()))
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

// ============================================================================
// Comparison & signal helpers
// ============================================================================

#[derive(Clone, Copy, Debug)]
struct DiffStats {
    max_abs_diff: f32,
    rms_diff: f64,
    mismatched_samples: usize,
    peak_a: f32,
}

fn diff_f32(a: &[f32], b: &[f32]) -> Result<DiffStats, StreamError> {
    if a.len() != b.len() {
        return Err(StreamError::Verify(format!(
            "length mismatch: {} vs {}",
            a.len(),
            b.len()
        )));
    }
    let mut max_abs = 0.0f32;
    let mut sum_sq = 0.0f64;
    let mut mismatched = 0usize;
    let mut peak_a = 0.0f32;
    for (&x, &y) in a.iter().zip(b.iter()) {
        peak_a = peak_a.max(x.abs());
        let d = (x - y).abs();
        if d > max_abs {
            max_abs = d;
        }
        if x.to_bits() != y.to_bits() {
            mismatched += 1;
        }
        sum_sq += (d as f64) * (d as f64);
    }
    Ok(DiffStats {
        max_abs_diff: max_abs,
        rms_diff: (sum_sq / a.len().max(1) as f64).sqrt(),
        mismatched_samples: mismatched,
        peak_a,
    })
}

fn rms_window(pcm: &[f32], start_frame: usize, end_frame: usize) -> f64 {
    let s = start_frame * 2;
    let e = (end_frame * 2).min(pcm.len());
    if e <= s {
        return 0.0;
    }
    let sum_sq: f64 = pcm[s..e].iter().map(|&v| (v as f64) * (v as f64)).sum();
    (sum_sq / (e - s) as f64).sqrt()
}

fn render_stream_to_wav(
    plan: Hmp2Plan,
    tail_frames: usize,
    block_frames: usize,
    dest: &Path,
    cancel: &AtomicBool,
    cancel_after_blocks: Option<usize>,
) -> Result<Value, StreamError> {
    if block_frames == 0 {
        return Err(StreamError::Usage("block-frames must be >= 1".into()));
    }
    let plan_bytes = plan.raw_bytes_len;
    let total_frames_expected = plan
        .frames
        .checked_add(tail_frames)
        .ok_or_else(|| StreamError::Dsp("total frames overflow".into()))?;
    let mut renderer = StatefulRenderer::new(plan, tail_frames)?;
    let mut block_buf = vec![0.0f32; block_frames * 2];
    let mut writer = StreamingWavWriter::create(dest, SAMPLE_RATE)?;
    let mut blocks = 0usize;
    let mut partial_blocks = 0usize;
    let mut peak = 0.0f32;
    let mut max_state_bytes = renderer.state_heap_bytes();
    let t0 = Instant::now();

    loop {
        if cancel.load(Ordering::Acquire) || cancel_after_blocks == Some(blocks) {
            let written = writer.frames_written;
            drop(writer); // TempFileGuard removes partial temp file atomically.
            return Err(StreamError::Cancelled {
                blocks_completed: blocks,
                frames_written: written,
            });
        }
        let n = renderer.render_block(block_frames, &mut block_buf)?;
        if n == 0 {
            break;
        }
        if n < block_frames {
            partial_blocks += 1;
        }
        for &v in &block_buf[..n * 2] {
            peak = peak.max(v.abs());
        }
        writer.write_interleaved_f32(&block_buf[..n * 2])?;
        blocks += 1;
        max_state_bytes = max_state_bytes.max(renderer.state_heap_bytes());
    }

    let io_bytes = writer.scratch_bytes();
    let written = writer.finish()?;
    if written as usize != total_frames_expected {
        return Err(StreamError::Verify(format!(
            "stream wrote {written} frames, expected {total_frames_expected}"
        )));
    }
    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let proc_mem = read_proc_mem();
    let block_bytes = block_buf.capacity() * size_of::<f32>();
    let peak_tracked = plan_bytes + max_state_bytes + block_bytes + io_bytes;

    Ok(json!({
        "mode": "stateful-stream",
        "synthesisStreaming": true,
        "outputStreaming": true,
        "engine": "stateful-rust-dsp-reference",
        "frames": written,
        "blockFrames": block_frames,
        "blocks": blocks,
        "partialBlocks": partial_blocks,
        "peak": peak,
        "wallMs": (elapsed_ms * 100.0).round() / 100.0,
        "memory": {
            "planBytes": plan_bytes,
            "dspStateBytes": max_state_bytes,
            "blockBufBytes": block_bytes,
            "wavIoBufBytes": io_bytes,
            "offlinePcmBytes": 0,
            "peakTrackedBytes": peak_tracked,
            "vmRssKiB": proc_mem.vm_rss_kib,
            "vmHwmKiB": proc_mem.vm_hwm_kib
        }
    }))
}

fn render_offline_to_wav(
    plan: Hmp2Plan,
    tail_frames: usize,
    dest: &Path,
    cancel: &AtomicBool,
) -> Result<Value, StreamError> {
    let plan_bytes = plan.raw_bytes_len;
    let mut renderer = StatefulRenderer::new(plan, tail_frames)?;
    let total = renderer.total_frames();
    let t0 = Instant::now();
    let mut pcm = Vec::new();
    pcm.try_reserve_exact(total * 2)
        .map_err(|e| StreamError::Dsp(format!("allocate offline PCM: {e}")))?;
    pcm.resize(total * 2, 0.0);
    let n = renderer.render_block(total, &mut pcm)?;
    if n != total {
        return Err(StreamError::Verify(format!("offline rendered {n}/{total} frames")));
    }
    if cancel.load(Ordering::Acquire) {
        return Err(StreamError::Cancelled {
            blocks_completed: 1,
            frames_written: 0,
        });
    }
    let state_bytes = renderer.state_heap_bytes();
    let peak = pcm.iter().fold(0.0f32, |acc, &v| acc.max(v.abs()));
    let mut writer = StreamingWavWriter::create(dest, SAMPLE_RATE)?;
    let io_bytes = writer.scratch_bytes();
    writer.write_interleaved_f32(&pcm)?;
    let written = writer.finish()?;
    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let proc_mem = read_proc_mem();
    let offline_bytes = pcm.capacity() * size_of::<f32>();

    Ok(json!({
        "mode": "stateful-offline",
        "synthesisStreaming": false,
        "outputStreaming": true,
        "engine": "stateful-rust-dsp-reference",
        "frames": written,
        "peak": peak,
        "wallMs": (elapsed_ms * 100.0).round() / 100.0,
        "memory": {
            "planBytes": plan_bytes,
            "dspStateBytes": state_bytes,
            "blockBufBytes": 0,
            "wavIoBufBytes": io_bytes,
            "offlinePcmBytes": offline_bytes,
            "peakTrackedBytes": plan_bytes + state_bytes + offline_bytes + io_bytes,
            "vmRssKiB": proc_mem.vm_rss_kib,
            "vmHwmKiB": proc_mem.vm_hwm_kib
        }
    }))
}

fn render_blood_output_only_to_wav(
    hmp2_bytes: &[u8],
    block_frames: usize,
    dest: &Path,
    cancel: &AtomicBool,
    cancel_after_blocks: Option<usize>,
) -> Result<Value, StreamError> {
    if block_frames == 0 {
        return Err(StreamError::Usage("block-frames must be >= 1".into()));
    }
    let t0 = Instant::now();
    // Output-only baseline: Blood synthesizes the entire stereo buffer upfront.
    let rendered = render_packed(hmp2_bytes, -1).map_err(StreamError::Dsp)?;
    let mut writer = StreamingWavWriter::create(dest, rendered.sr)?;
    let mut blocks = 0usize;
    let mut partial_blocks = 0usize;
    for chunk in rendered.pcm.chunks(block_frames * 2) {
        if cancel.load(Ordering::Acquire) || cancel_after_blocks == Some(blocks) {
            let written = writer.frames_written;
            drop(writer);
            return Err(StreamError::Cancelled {
                blocks_completed: blocks,
                frames_written: written,
            });
        }
        if chunk.len() < block_frames * 2 {
            partial_blocks += 1;
        }
        writer.write_interleaved_f32(chunk)?;
        blocks += 1;
    }
    let io_bytes = writer.scratch_bytes();
    let written = writer.finish()?;
    let elapsed_ms = t0.elapsed().as_secs_f64() * 1000.0;
    let proc_mem = read_proc_mem();
    let offline_bytes = rendered.pcm.capacity() * size_of::<f32>();

    Ok(json!({
        "mode": "blood-output-only",
        "synthesisStreaming": false,
        "outputStreaming": true,
        "engine": "blood-render_packed-one-shot",
        "frames": written,
        "blockFrames": block_frames,
        "blocks": blocks,
        "partialBlocks": partial_blocks,
        "peak": rendered.peak,
        "bloodRenderMs": (rendered.render_ms * 100.0).round() / 100.0,
        "wallMs": (elapsed_ms * 100.0).round() / 100.0,
        "memory": {
            "planBytes": hmp2_bytes.len(),
            "dspStateBytes": 0,
            "blockBufBytes": 0,
            "wavIoBufBytes": io_bytes,
            "offlinePcmBytes": offline_bytes,
            "peakTrackedBytes": hmp2_bytes.len() + offline_bytes + io_bytes,
            "vmRssKiB": proc_mem.vm_rss_kib,
            "vmHwmKiB": proc_mem.vm_hwm_kib
        }
    }))
}

fn read_wav_stereo_i16(path: &Path) -> Result<(u32, Vec<i16>), StreamError> {
    let bytes = fs::read(path)
        .map_err(|e| StreamError::Io(format!("read WAV {}: {e}", path.display())))?;
    if bytes.len() < 44 || &bytes[0..4] != b"RIFF" || &bytes[8..12] != b"WAVE" {
        return Err(StreamError::Verify("invalid WAV header".into()));
    }
    let channels = rd_u16(&bytes, 22);
    let sr = rd_u32(&bytes, 24);
    let bits = rd_u16(&bytes, 34);
    let data_len = rd_u32(&bytes, 40) as usize;
    if channels != 2 || bits != 16 || bytes.len() != 44 + data_len || !data_len.is_multiple_of(4) {
        return Err(StreamError::Verify(format!(
            "unexpected WAV layout: ch={channels} sr={sr} bits={bits} data={data_len} total={}",
            bytes.len()
        )));
    }
    let mut out = Vec::with_capacity(data_len / 2);
    for c in bytes[44..].chunks_exact(2) {
        out.push(i16::from_le_bytes([c[0], c[1]]));
    }
    Ok((sr, out))
}

fn count_tmp_files(dir: &Path) -> Result<usize, StreamError> {
    let mut count = 0usize;
    for entry in fs::read_dir(dir).map_err(|e| StreamError::Io(format!("read_dir: {e}")))? {
        let entry = entry.map_err(|e| StreamError::Io(format!("dir entry: {e}")))?;
        let name = entry.file_name();
        if name.to_string_lossy().starts_with(".hem-stream-") {
            count += 1;
        }
    }
    Ok(count)
}

fn sample_project_ir(duration_sec: f64) -> Value {
    json!({
        "irVersion": 1,
        "meta": {"title": "stream-23-probe", "tempo": 120, "bars": 2, "durationSec": duration_sec},
        "mixer": {
            "master": {"gainDb": -1, "ceilingDb": -0.5, "comp": {"threshDb": -12, "ratio": 3}},
            "sends": [
                {"id": "verb", "type": "reverb", "params": {"decay": 2.4, "damp": 0.45, "predelayMs": 15, "return": 0.75}},
                {"id": "echo", "type": "delay", "params": {"timeMs": 220, "feedback": 0.45, "return": 0.55}},
                {"id": "ch", "type": "chorus", "params": {"rate": 0.8, "depth": 0.65, "mix": 0.5, "return": 0.4}}
            ],
            "buses": []
        },
        "channels": [
            {"id": "lead", "synth": "bell", "gainDb": -3, "pan": -0.3, "sends": {"verb": 0.6, "echo": 0.5, "ch": 0.35}, "params": {"cutoff": 3200, "resonance": 0.25}},
            {"id": "bass", "synth": "pluck_bass", "gainDb": -4, "pan": 0.25, "sends": {"verb": 0.2, "echo": 0.2}, "params": {"cutoff": 1400}}
        ],
        "patterns": {
            "p": {"bars": 1, "notes": [
                {"ch": "lead", "beat": 0.0, "dur": 0.5, "midi": 64, "freq": 0, "vel": 0.85},
                {"ch": "bass", "beat": 0.0, "dur": 0.75, "midi": 40, "freq": 0, "vel": 0.8},
                {"ch": "lead", "beat": 1.0, "dur": 0.5, "midi": 67, "freq": 0, "vel": 0.75},
                {"ch": "lead", "beat": 2.0, "dur": 0.5, "midi": 71, "freq": 0, "vel": 0.8}
            ]}
        },
        "playlist": [{"pattern": "p", "bar": 0, "repeat": 1}],
        "automation": [
            {"target": "lead.cutoff", "points": [
                {"bar": 0, "val": 900, "curve": "linear"},
                {"bar": 1, "val": 4800, "curve": "exp"}
            ]}
        ]
    })
}

// ============================================================================
// Subcommands: verify, bench-mem/render, blood-compare
// ============================================================================

fn run_verify() -> Result<Value, StreamError> {
    let dir = TempDir::new("hem-stream-23-")?;
    let ir = sample_project_ir(2.0);
    let hmp2_bytes = pack_project(&ir).map_err(StreamError::InvalidPlan)?;
    let plan = Hmp2Plan::parse(&hmp2_bytes)?;

    // 1. Offline reference of stateful Rust DSP.
    let mut offline_r = StatefulRenderer::new(plan.clone(), 0)?;
    let mut offline_pcm = vec![0.0f32; plan.frames * 2];
    let rendered = offline_r.render_block(plan.frames, &mut offline_pcm)?;
    if rendered != plan.frames {
        return Err(StreamError::Verify("offline render truncated".into()));
    }

    // 2. Compare streaming across exact, prime, tiny, and oversized block sizes.
    let block_sizes = [1usize, 127, 128, 257, 4096, 4097, plan.frames + 512];
    let mut block_checks = Vec::new();
    for &bs in &block_sizes {
        let mut r = StatefulRenderer::new(plan.clone(), 0)?;
        let mut streamed = Vec::with_capacity(plan.frames * 2);
        let mut scratch = vec![0.0f32; bs * 2];
        let mut blocks = 0usize;
        let mut partials = 0usize;
        loop {
            let n = r.render_block(bs, &mut scratch)?;
            if n == 0 {
                break;
            }
            if n < bs {
                partials += 1;
            }
            streamed.extend_from_slice(&scratch[..n * 2]);
            blocks += 1;
        }
        let stats = diff_f32(&offline_pcm, &streamed)?;
        if stats.mismatched_samples != 0 || stats.peak_a <= 0.01 {
            return Err(StreamError::Verify(format!(
                "block size {bs} mismatch: max={} mismatched={} peak={}",
                stats.max_abs_diff, stats.mismatched_samples, stats.peak_a
            )));
        }
        block_checks.push(json!({
            "blockFrames": bs,
            "blocks": blocks,
            "partialBlocks": partials,
            "maxAbsDiff": stats.max_abs_diff,
            "rmsDiff": stats.rms_diff,
            "mismatchedSamples": stats.mismatched_samples,
            "peak": stats.peak_a
        }));
    }

    // 3. FX tails test (reverb + ping-pong delay + chorus beyond nominal project end).
    let tail_frames = SAMPLE_RATE as usize; // 1.0 s tail
    let tail_plan_bytes = build_synthetic_hmp2(
        24_000, // 0.5 s dry project window
        false,  // disable fade so decay is directly measurable
        true,   // bypass master comp for cleaner tail decay observation
        default_fx(),
        &[NoteEvent {
            frame: 0,
            length: 4800, // 100 ms note
            freq: 440.0,
            gain: 0.9,
            channel: 0,
            preset_override: u16::MAX,
            seed: 42,
        }],
        &[],
    );
    let tail_plan = Hmp2Plan::parse(&tail_plan_bytes)?;
    let mut tail_off_r = StatefulRenderer::new(tail_plan.clone(), tail_frames)?;
    let mut tail_off_pcm = vec![0.0f32; (tail_plan.frames + tail_frames) * 2];
    tail_off_r.render_block(tail_plan.frames + tail_frames, &mut tail_off_pcm)?;

    let mut tail_st_r = StatefulRenderer::new(tail_plan.clone(), tail_frames)?;
    let mut tail_st_pcm = Vec::with_capacity(tail_off_pcm.len());
    let mut tail_buf = vec![0.0f32; 257 * 2];
    loop {
        let n = tail_st_r.render_block(257, &mut tail_buf)?;
        if n == 0 {
            break;
        }
        tail_st_pcm.extend_from_slice(&tail_buf[..n * 2]);
    }
    let tail_diff = diff_f32(&tail_off_pcm, &tail_st_pcm)?;
    let w1_rms = rms_window(&tail_st_pcm, 24_000, 36_000);
    let w2_rms = rms_window(&tail_st_pcm, 36_000, 48_000);
    let w3_rms = rms_window(&tail_st_pcm, 48_000, 72_000);
    if tail_diff.mismatched_samples != 0 || !(w1_rms > 1.0e-4 && w3_rms > 1.0e-6) {
        return Err(StreamError::Verify(format!(
            "FX tail check failed: mismatched={} w1={w1_rms} w2={w2_rms} w3={w3_rms}",
            tail_diff.mismatched_samples
        )));
    }
    // Confirm truncating tail to 0 matches the prefix up to project_frames exactly (fade=false).
    let mut notail_r = StatefulRenderer::new(tail_plan.clone(), 0)?;
    let mut notail_pcm = vec![0.0f32; tail_plan.frames * 2];
    notail_r.render_block(tail_plan.frames, &mut notail_pcm)?;
    let prefix_diff = diff_f32(&notail_pcm, &tail_st_pcm[..tail_plan.frames * 2])?;
    if prefix_diff.mismatched_samples != 0 {
        return Err(StreamError::Verify("tail=0 prefix diverged from tailed render".into()));
    }

    // 4. Partial-block and short-fade WAV header checks.
    let mut partial_checks = Vec::new();
    for &(frames, bs) in &[(1usize, 256usize), (479, 128), (480, 128), (481, 128), (1000, 256)] {
        let pb = build_synthetic_hmp2(
            frames,
            true,
            false,
            default_fx(),
            &[NoteEvent {
                frame: 0,
                length: frames.min(200) as u64,
                freq: 330.0,
                gain: 0.7,
                channel: 0,
                preset_override: u16::MAX,
                seed: 7,
            }],
            &[],
        );
        let p = Hmp2Plan::parse(&pb)?;
        let out_wav = dir.path.join(format!("partial-{frames}-{bs}.wav"));
        let report = render_stream_to_wav(p.clone(), 0, bs, &out_wav, &AtomicBool::new(false), None)?;
        let (sr, wav_pcm) = read_wav_stereo_i16(&out_wav)?;
        if sr != SAMPLE_RATE || wav_pcm.len() != frames * 2 {
            return Err(StreamError::Verify(format!(
                "partial WAV mismatch for frames={frames}: got {} samples",
                wav_pcm.len()
            )));
        }
        // Check end-of-stream fade reaches zero on the last stereo frame.
        let last_l = wav_pcm[wav_pcm.len() - 2];
        let last_r = wav_pcm[wav_pcm.len() - 1];
        if last_l != 0 || last_r != 0 {
            return Err(StreamError::Verify(format!(
                "expected final faded sample == 0 for frames={frames}, got ({last_l},{last_r})"
            )));
        }
        partial_checks.push(json!({
            "frames": frames,
            "blockFrames": bs,
            "partialBlocks": report["partialBlocks"],
            "finalFrameI16": [last_l, last_r]
        }));
    }

    // 5. Atomic cancellation tests (sentinel preserved, absent target stays absent, no .tmp leftovers).
    let cancel_dir = dir.path.join("cancel");
    fs::create_dir_all(&cancel_dir)
        .map_err(|e| StreamError::Io(format!("create cancel dir: {e}")))?;
    let sentinel_path = cancel_dir.join("existing.wav");
    let sentinel_bytes = b"ORIGINAL-APPROVED-TAKE-SENTINEL".to_vec();
    fs::write(&sentinel_path, &sentinel_bytes)
        .map_err(|e| StreamError::Io(format!("write sentinel: {e}")))?;
    let flag = AtomicBool::new(false);
    let err_mid = render_stream_to_wav(plan.clone(), 0, 128, &sentinel_path, &flag, Some(3))
        .expect_err("mid-stream cancel must fail");
    if !matches!(err_mid, StreamError::Cancelled { blocks_completed: 3, .. }) {
        return Err(StreamError::Verify(format!("unexpected cancel error: {err_mid}")));
    }
    let after_bytes = fs::read(&sentinel_path)
        .map_err(|e| StreamError::Io(format!("read sentinel: {e}")))?;
    if after_bytes != sentinel_bytes {
        return Err(StreamError::Verify("sentinel destination was corrupted on cancel".into()));
    }
    let absent_path = cancel_dir.join("never-created.wav");
    let flag_b0 = AtomicBool::new(true);
    let _ = render_stream_to_wav(plan.clone(), 0, 128, &absent_path, &flag_b0, None)
        .expect_err("block-0 cancel must fail");
    if absent_path.exists() {
        return Err(StreamError::Verify("absent destination was created on block-0 cancel".into()));
    }
    let leftovers = count_tmp_files(&cancel_dir)?;
    if leftovers != 0 {
        return Err(StreamError::Verify(format!("{leftovers} temp files left after cancel")));
    }

    // 6. Real Blood one-shot vs output-only streaming check.
    let blood_wav = dir.path.join("blood-out.wav");
    let blood_report =
        render_blood_output_only_to_wav(&hmp2_bytes, 257, &blood_wav, &AtomicBool::new(false), None)?;
    let (bsr, blood_i16) = read_wav_stereo_i16(&blood_wav)?;
    let blood_ref = render_packed(&hmp2_bytes, -1).map_err(StreamError::Dsp)?;
    if bsr != SAMPLE_RATE || blood_i16.len() != blood_ref.pcm.len() {
        return Err(StreamError::Verify("Blood output-only WAV length mismatch".into()));
    }
    for (i, (&q, &v)) in blood_i16.iter().zip(blood_ref.pcm.iter()).enumerate() {
        let exp = (v.clamp(-1.0, 1.0) * 32_767.0).round() as i16;
        if q != exp {
            return Err(StreamError::Verify(format!(
                "Blood output-only WAV diverged at sample {i}: {q} vs {exp}"
            )));
        }
    }

    // 7. Reject sample-plane HMP2 cleanly (never silently drop).
    let valid = make_long_benchmark_plan(2.0, false)?;
    Hmp2Plan::parse(&valid)?;
    let ev = 96 + 64 * rd_u16(&valid, 20) as usize;
    let au = ev + 32 * rd_u32(&valid, 24) as usize;
    for (offset, bytes) in [
        (ev + 8, 24001f32.to_le_bytes().to_vec()),
        (ev + 12, 1.26f32.to_le_bytes().to_vec()),
        (ev + 24, vec![1]),
        (au + 12, vec![255, 255]),
        (au + 15, vec![1]),
        (au + 8, 1.1f32.to_le_bytes().to_vec()),
    ] {
        let mut bad = valid.clone();
        bad[offset..offset+bytes.len()].copy_from_slice(&bytes);
        if Hmp2Plan::parse(&bad).is_ok() {
            return Err(StreamError::Verify(format!("accepted invalid field at {offset}")));
        }
    }
    let mut plane_hdr = hmp2_bytes.clone();
    let flags = rd_u16(&plane_hdr, 6) | 4;
    put_u16(&mut plane_hdr, 6, flags);
    let rejected_planes = matches!(Hmp2Plan::parse(&plane_hdr), Err(StreamError::Unsupported(_)));
    if !rejected_planes {
        return Err(StreamError::Verify("expected Unsupported error for sample planes".into()));
    }

    Ok(json!({
        "ok": true,
        "explicitScope": {
            "statefulRustDsp": "streaming synthesis + stateful FX + streaming WAV output (pure Rust HMP2 v1/v2 reference)",
            "bloodEngine": "output-only streaming around one-shot render_packed (Blood 973a3dd has no stateful streaming ABI)"
        },
        "hmp2Bytes": hmp2_bytes.len(),
        "hmp2Version": plan.version,
        "frames": plan.frames,
        "blockParityChecks": block_checks,
        "fxTailCheck": {
            "dryFrames": tail_plan.frames,
            "tailFrames": tail_frames,
            "maxAbsDiff": tail_diff.max_abs_diff,
            "mismatchedSamples": tail_diff.mismatched_samples,
            "prefixMismatchedSamples": prefix_diff.mismatched_samples,
            "rmsAfterNote": {
                "frames_24k_36k": w1_rms,
                "frames_36k_48k": w2_rms,
                "frames_48k_72k": w3_rms
            }
        },
        "partialBlockChecks": partial_checks,
        "cancellationCheck": {
            "sentinelPreserved": true,
            "absentTargetNotCreated": true,
            "tempLeftovers": leftovers
        },
        "bloodOutputOnlyCheck": {
            "synthesisStreaming": false,
            "outputStreaming": true,
            "wavExactMatchToOffline": true,
            "peak": blood_report["peak"]
        },
        "samplePlaneRejected": rejected_planes
    }))
}

fn run_blood_compare(duration_sec: f64, block_frames: usize, out_dir: &Path) -> Result<Value, StreamError> {
    fs::create_dir_all(out_dir)
        .map_err(|e| StreamError::Io(format!("create out dir: {e}")))?;
    let ir = sample_project_ir(duration_sec);
    let bytes = pack_project(&ir).map_err(StreamError::InvalidPlan)?;
    let plan = Hmp2Plan::parse(&bytes)?;
    let rust_wav = out_dir.join("stateful-rust-stream.wav");
    let blood_wav = out_dir.join("blood-output-only.wav");
    let rust_report = render_stream_to_wav(plan, 0, block_frames, &rust_wav, &AtomicBool::new(false), None)?;
    let blood_report = render_blood_output_only_to_wav(&bytes, block_frames, &blood_wav, &AtomicBool::new(false), None)?;
    Ok(json!({
        "ok": true,
        "hmp2Bytes": bytes.len(),
        "statefulRustStream": rust_report,
        "bloodOutputOnly": blood_report,
        "note": "Blood 973a3dd exposes only one-shot render_packed; PCM between the Rust reference synth and Blood HVoice oscillators is expected to differ in timbre."
    }))
}

fn usage() -> StreamError {
    StreamError::Usage(
        "Usage:\n\
         \x20 stream-23 verify\n\
         \x20 stream-23 bench-mem --mode <stateful-stream|stateful-offline|blood-output-only> \
         [--duration-sec 10] [--block-frames 1024] [--tail-frames 0] [--fade true|false] \
         [--cancel-after-blocks N] --out <path.wav>\n\
         \x20 stream-23 blood-compare [--duration-sec 2] [--block-frames 257] --out-dir <dir>"
            .into(),
    )
}

fn run() -> Result<(), StreamError> {
    let args: Vec<String> = env::args().skip(1).collect();
    let cmd = args.first().map(String::as_str).unwrap_or("verify");
    let out = match cmd {
        "verify" => run_verify()?,
        "bench-mem" | "render" => {
            let mut mode = String::from("stateful-stream");
            let mut duration_sec = 10.0f64;
            let mut block_frames = 1024usize;
            let mut tail_frames = 0usize;
            let mut fade = true;
            let mut cancel_after: Option<usize> = None;
            let mut out_path: Option<PathBuf> = None;
            let mut i = 1usize;
            while i < args.len() {
                let flag = args[i].as_str();
                let next = |i: &mut usize| -> Result<&str, StreamError> {
                    *i += 1;
                    args.get(*i).map(String::as_str).ok_or_else(usage)
                };
                match flag {
                    "--mode" => mode = next(&mut i)?.to_string(),
                    "--duration-sec" => {
                        duration_sec = next(&mut i)?.parse().map_err(|_| usage())?;
                    }
                    "--block-frames" => {
                        block_frames = next(&mut i)?.parse().map_err(|_| usage())?;
                    }
                    "--tail-frames" => {
                        tail_frames = next(&mut i)?.parse().map_err(|_| usage())?;
                    }
                    "--fade" => {
                        fade = match next(&mut i)? {
                            "true" | "1" => true,
                            "false" | "0" => false,
                            _ => return Err(usage()),
                        };
                    }
                    "--cancel-after-blocks" => {
                        cancel_after = Some(next(&mut i)?.parse().map_err(|_| usage())?);
                    }
                    "--out" => out_path = Some(PathBuf::from(next(&mut i)?)),
                    _ => return Err(usage()),
                }
                i += 1;
            }
            let out_path = out_path.ok_or_else(usage)?;
            let bytes = make_long_benchmark_plan(duration_sec, fade)?;
            let plan = Hmp2Plan::parse(&bytes)?;
            let cancel = AtomicBool::new(false);
            match mode.as_str() {
                "stateful-stream" => {
                    render_stream_to_wav(plan, tail_frames, block_frames, &out_path, &cancel, cancel_after)?
                }
                "stateful-offline" => {
                    if cancel_after.is_some() {
                        cancel.store(true, Ordering::Release);
                    }
                    render_offline_to_wav(plan, tail_frames, &out_path, &cancel)?
                }
                "blood-output-only" => {
                    if tail_frames != 0 {
                        return Err(StreamError::Unsupported(
                            "blood-output-only cannot append tail_frames without changing the HMP2 plan".into(),
                        ));
                    }
                    render_blood_output_only_to_wav(&bytes, block_frames, &out_path, &cancel, cancel_after)?
                }
                _ => return Err(usage()),
            }
        }
        "blood-compare" => {
            let mut duration_sec = 2.0f64;
            let mut block_frames = 257usize;
            let mut out_dir: Option<PathBuf> = None;
            let mut i = 1usize;
            while i < args.len() {
                let next = |i: &mut usize| -> Result<&str, StreamError> {
                    *i += 1;
                    args.get(*i).map(String::as_str).ok_or_else(usage)
                };
                match args[i].as_str() {
                    "--duration-sec" => duration_sec = next(&mut i)?.parse().map_err(|_| usage())?,
                    "--block-frames" => block_frames = next(&mut i)?.parse().map_err(|_| usage())?,
                    "--out-dir" => out_dir = Some(PathBuf::from(next(&mut i)?)),
                    _ => return Err(usage()),
                }
                i += 1;
            }
            let out_dir = out_dir.ok_or_else(usage)?;
            run_blood_compare(duration_sec, block_frames, &out_dir)?
        }
        "--help" | "-h" | "help" => {
            println!("{}", usage());
            return Ok(());
        }
        _ => return Err(usage()),
    };
    println!(
        "{}",
        serde_json::to_string_pretty(&out).map_err(|e| StreamError::Io(e.to_string()))?
    );
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(err) => {
            eprintln!("{err}");
            ExitCode::FAILURE
        }
    }
}

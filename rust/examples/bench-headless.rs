use serde_json::json;
use std::collections::HashMap;
use std::env;
use std::ffi::OsStr;
use std::fs::{self, DirBuilder, File};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

const HMP2_HEADER_BYTES: usize = 32;
const HMP2_CHANNEL_BYTES: usize = 64;
const HMP2_FX_BYTES: usize = 64;
const HMP2_EVENT_BYTES: usize = 32;
const HMP2_AUTO_BYTES: usize = 16;
const HMP2_SAMPLE_RATE: u32 = 48_000;
const HMP2_MAX_FRAMES: u32 = 28_800_000;
const HMP2_MAX_CHANNELS: usize = 16;
const HMP2_MAX_EVENTS: usize = 65_536;
const HMP2_MAX_AUTOMATIONS: usize = 65_536;
const DEFAULT_WARMUP: usize = 5;
const DEFAULT_RUNS: usize = 30;
const MAX_WARMUP: usize = 10_000;
const MAX_RUNS: usize = 100_000;
const RANGE_EPS: f64 = 1e-6;

const DEFAULT_FX_REVERB_TIME: f32 = 2.0;
const DEFAULT_FX_REVERB_DAMP: f32 = 0.4;
const DEFAULT_FX_REVERB_PREDELAY_MS: f32 = 0.0;
const DEFAULT_FX_DELAY_TIME_MS: f32 = 250.0;
const DEFAULT_FX_CHORUS_RATE: f32 = 0.5;

const CHANNEL_PARAM_BOUNDS: [(usize, f64, f64); 12] = [
    (4, 0.0, 2.0),       // gain
    (8, -1.0, 1.0),      // pan
    (12, 0.0, 1.0),      // brightness
    (16, 0.0, 1.0),      // space
    (20, 0.0, 1.0),      // punch
    (24, 0.0, 1.0),      // drive
    (28, 0.0, 20_000.0), // cutoffHz
    (32, -1.0, 1.0),     // resonance
    (36, 0.0, 1.0),      // sendReverb
    (40, 0.0, 1.0),      // sendDelay
    (44, 0.0, 1.0),      // sendChorus
    (48, -24.0, 24.0),   // tuneSemitones
];

const FX_PARAM_BOUNDS: [(usize, f64, f64); 15] = [
    (0, 0.2, 8.0),      // reverbTime
    (4, 0.0, 1.0),      // reverbDamp
    (8, 0.0, 150.0),    // reverbPredelayMs
    (12, 0.0, 1.5),     // reverbReturn
    (16, 20.0, 1300.0), // delayTimeMs
    (20, 0.0, 0.82),    // delayFeedback
    (24, 0.0, 1.5),     // delayReturn
    (32, 0.05, 8.0),    // chorusRate
    (36, 0.0, 2.0),     // chorusDepth
    (40, 0.0, 1.0),     // chorusMix
    (44, 0.0, 1.5),     // chorusReturn
    (48, 0.0, 2.0),     // masterGain
    (52, -30.0, 0.0),   // compThresholdDb
    (56, 1.2, 12.0),    // compRatio
    (60, 0.5, 0.98),    // ceiling
];

const AUTO_PARAM_BOUNDS: [(f64, f64); 19] = [
    (0.0, 2.0),
    (-1.0, 1.0),
    (0.0, 20_000.0),
    (0.0, 1.0),
    (0.0, 1.0),
    (0.0, 1.0),
    (0.0, 1.0),
    (0.0, 1.0),
    (0.0, 1.0),
    (0.0, 1.0),
    (0.0, 1.0),
    (0.0, 2.0),
    (0.0, 1.5),
    (0.0, 1.5),
    (0.0, 1.0),
    (0.2, 8.0),
    (20.0, 1300.0),
    (0.0, 0.82),
    (0.0, 2.0),
];

fn is_fm_preset(preset: u16) -> bool {
    preset <= 3
}

fn is_pluck_preset(preset: u16) -> bool {
    preset == 8 || preset == 9
}

fn is_supported_preset(preset: u16) -> bool {
    is_fm_preset(preset) || is_pluck_preset(preset)
}

fn read_u16_le(b: &[u8], offset: usize) -> u16 {
    u16::from_le_bytes([b[offset], b[offset + 1]])
}

fn read_u32_le(b: &[u8], offset: usize) -> u32 {
    u32::from_le_bytes([b[offset], b[offset + 1], b[offset + 2], b[offset + 3]])
}

fn read_f32_le(b: &[u8], offset: usize) -> f32 {
    f32::from_le_bytes([b[offset], b[offset + 1], b[offset + 2], b[offset + 3]])
}

fn write_u16_le(b: &mut [u8], offset: usize, value: u16) {
    b[offset..offset + 2].copy_from_slice(&value.to_le_bytes());
}

fn write_u32_le(b: &mut [u8], offset: usize, value: u32) {
    b[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
}

fn write_f32_le(b: &mut [u8], offset: usize, value: f32) {
    b[offset..offset + 4].copy_from_slice(&value.to_le_bytes());
}

fn in_range(n: f64, lo: f64, hi: f64) -> bool {
    n.is_finite() && n >= lo - RANGE_EPS && n <= hi + RANGE_EPS
}

fn validate_lane(target: u16, param: u8, value: f64, curve: u8) -> bool {
    if (target == 0xffff) != (param >= 11) {
        return false;
    }
    if curve == 1 && !matches!(param, 2 | 15 | 16) {
        return false;
    }
    let Some(&(lo, hi)) = AUTO_PARAM_BOUNDS.get(param as usize) else {
        return false;
    };
    if param == 2 && value != 0.0 && value < 20.0 {
        return false;
    }
    in_range(value, lo, hi)
}

/// Host-side strict structural/semantic validator mirroring `lib/hmp2.mjs` return codes.
fn validate_hmp2(b: &[u8]) -> u8 {
    if b.len() < HMP2_HEADER_BYTES {
        return 2;
    }
    let version = read_u16_le(b, 4);
    if &b[0..4] != b"HMP2"
        || !matches!(version, 1 | 2)
        || read_u32_le(b, 8) as usize != b.len()
        || !b.len().is_multiple_of(8)
    {
        return 2;
    }

    let flags = read_u16_le(b, 6);
    let frames = read_u32_le(b, 12);
    let sr = read_u32_le(b, 16);
    let c = read_u16_le(b, 20) as usize;
    let reserved = read_u16_le(b, 22) as usize;
    let e = read_u32_le(b, 24) as usize;
    let a = read_u32_le(b, 28) as usize;

    if flags & !7 != 0 {
        return 8;
    }
    if sr != HMP2_SAMPLE_RATE {
        return 3;
    }
    if frames < 1
        || frames > HMP2_MAX_FRAMES
        || c < 1
        || c > HMP2_MAX_CHANNELS
        || e > HMP2_MAX_EVENTS
        || a > HMP2_MAX_AUTOMATIONS
    {
        return 4;
    }

    let extended = version == 2;
    if extended && reserved > 16 {
        return 4;
    }
    if !extended && reserved != 0 {
        return 2;
    }

    let ext_bytes = if extended {
        match c.checked_add(reserved).and_then(|n| n.checked_mul(32)) {
            Some(v) => v,
            None => return 2,
        }
    } else {
        0
    };
    let table = match Some(HMP2_HEADER_BYTES)
        .and_then(|x| c.checked_mul(HMP2_CHANNEL_BYTES)?.checked_add(x))
        .and_then(|x| x.checked_add(HMP2_FX_BYTES))
        .and_then(|x| e.checked_mul(HMP2_EVENT_BYTES)?.checked_add(x))
        .and_then(|x| a.checked_mul(HMP2_AUTO_BYTES)?.checked_add(x))
        .and_then(|x| x.checked_add(ext_bytes))
    {
        Some(v) => v,
        None => return 2,
    };

    if flags & 4 != 0 {
        let Some(table_plus_offsets) = c.checked_mul(4).and_then(|x| table.checked_add(x)) else {
            return 8;
        };
        if table_plus_offsets > b.len() {
            return 8;
        }
        let mut end = table_plus_offsets;
        for i in 0..c {
            let offset = read_u32_le(b, table + 4 * i) as usize;
            if offset == 0 {
                continue;
            }
            if offset != end {
                return 2;
            }
            let Some(plane_bytes) = (frames as usize).checked_mul(4) else {
                return 4;
            };
            let Some(next_end) = end.checked_add(plane_bytes) else {
                return 2;
            };
            end = next_end;
        }
        let count = (end - table_plus_offsets) / 4;
        if count == 0 || count > 32_000_000 {
            return 4;
        }
        let Some(padded) = end.checked_add(7).map(|x| (x / 8) * 8) else {
            return 2;
        };
        if padded != b.len() || b[end..].iter().any(|&x| x != 0) {
            return 2;
        }
        let mut idx = table_plus_offsets;
        while idx < end {
            let sample = read_f32_le(b, idx) as f64;
            if !(sample.abs() <= 128.0) {
                return 7;
            }
            idx += 4;
        }
    } else if b.len() != table {
        return 2;
    }

    let mut o = HMP2_HEADER_BYTES;
    for _ in 0..c {
        let preset = read_u16_le(b, o);
        let ch_flags = read_u16_le(b, o + 2);
        if preset > 15 || ch_flags & !15 != 0 {
            return 7;
        }
        for &(field_off, lo, hi) in &CHANNEL_PARAM_BOUNDS {
            let val = read_f32_le(b, o + field_off) as f64;
            if !in_range(val, lo, hi) {
                return 7;
            }
            if field_off == 28 && val != 0.0 && val < 20.0 {
                return 7;
            }
            if field_off == 32 && val != -1.0 && val < 0.0 {
                return 7;
            }
        }
        if read_f32_le(b, o + 52) != 0.0
            || read_f32_le(b, o + 56) != 0.0
            || read_f32_le(b, o + 60) != 0.0
        {
            return 7;
        }
        o += HMP2_CHANNEL_BYTES;
    }

    for &(field_off, lo, hi) in &FX_PARAM_BOUNDS {
        let val = read_f32_le(b, o + field_off) as f64;
        if !in_range(val, lo, hi) {
            return 7;
        }
    }
    let delay_cutoff = read_f32_le(b, o + 28) as f64;
    if delay_cutoff != 0.0 && (!extended || !(delay_cutoff >= 20.0 && delay_cutoff <= 20_000.0)) {
        return 7;
    }
    o += HMP2_FX_BYTES;

    let mut last_start: Option<u32> = None;
    for _ in 0..e {
        let start = read_u32_le(b, o);
        let len = read_u32_le(b, o + 4);
        let freq = read_f32_le(b, o + 8) as f64;
        let gain = read_f32_le(b, o + 12) as f64;
        let ch = read_u16_le(b, o + 16) as usize;
        let preset = read_u16_le(b, o + 18);
        if start >= frames
            || len < 1
            || !freq.is_finite()
            || freq < 0.0
            || freq > 24_000.0
            || !gain.is_finite()
            || gain < 0.0
            || gain > 1.25
            || ch >= c
            || !(preset == 0xffff || preset <= 15)
        {
            return 7;
        }
        if let Some(prev) = last_start
            && start < prev
        {
            return 6;
        }
        last_start = Some(start);
        if read_u32_le(b, o + 24) != 0 || read_u32_le(b, o + 28) != 0 {
            return 7;
        }
        o += HMP2_EVENT_BYTES;
    }

    let mut prior_key: Option<(u16, u8, u32)> = None;
    for _ in 0..a {
        let frame = read_u32_le(b, o);
        let _ramp = read_u32_le(b, o + 4);
        let value = read_f32_le(b, o + 8) as f64;
        let target = read_u16_le(b, o + 12);
        let param = b[o + 14];
        let curve = b[o + 15];
        if frame >= frames
            || !value.is_finite()
            || !(target == 0xffff || (target as usize) < c)
            || param > 18
            || curve > 2
            || !validate_lane(target, param, value, curve)
        {
            return 7;
        }
        let key = (target, param, frame);
        if let Some(prev) = prior_key
            && key <= prev
        {
            return 6;
        }
        prior_key = Some(key);
        o += HMP2_AUTO_BYTES;
    }

    if extended {
        let valid_opt = |offset: usize, lo: f64, hi: f64, def: Option<f64>| -> bool {
            let v = read_f32_le(b, offset) as f64;
            def.is_some_and(|d| v == d) || (v >= lo && v <= hi)
        };
        for i in 0..(c + reserved) {
            let route = read_u32_le(b, o) as usize;
            if route != 0xffff_ffff && (route >= reserved || (i >= c && route <= i - c)) {
                return 7;
            }
            if i < c {
                if !valid_opt(o + 4, 0.0, 5.0, Some(-1.0))
                    || !valid_opt(o + 8, 0.0, 5.0, Some(-1.0))
                    || !valid_opt(o + 12, 0.0, 1.0, Some(-1.0))
                    || !valid_opt(o + 16, 0.0, 5.0, Some(-1.0))
                    || !valid_opt(o + 20, 0.0, 2.0, None)
                    || !valid_opt(o + 24, 0.0, 0.9, None)
                    || !valid_opt(o + 28, 0.0, 1.0, None)
                {
                    return 7;
                }
            } else if read_u32_le(b, o + 4) > 1
                || !valid_opt(o + 8, 0.0, 4.0, None)
                || !valid_opt(o + 12, -1.0, 1.0, None)
                || !valid_opt(o + 16, -60.0, 0.0, None)
                || !valid_opt(o + 20, 1.0, 20.0, None)
                || !valid_opt(o + 24, 20.0, 20_000.0, Some(0.0))
                || !valid_opt(o + 28, 0.0, 1.0, None)
            {
                return 7;
            }
            o += 32;
        }
    }

    0
}

struct ChannelInfo {
    index: usize,
    preset: u16,
    gain: f32,
    pan: f32,
    cutoff_hz: f32,
    brightness: f32,
    space: f32,
    punch: f32,
    tune_semitones: f32,
}

struct EventInfo {
    offset: usize,
    channel: usize,
    preset_override: u16,
}

struct ParsedHmp2 {
    version: u16,
    flags: u16,
    frames: u32,
    channels: Vec<ChannelInfo>,
    events: Vec<EventInfo>,
    raw: Vec<u8>,
    num_buses: u16,
    num_automations: u32,
}

fn parse_hmp2(raw: Vec<u8>) -> Result<ParsedHmp2, String> {
    let code = validate_hmp2(&raw);
    if code != 0 {
        return Err(format!("Invalid HMP2 (code {code})"));
    }
    let version = read_u16_le(&raw, 4);
    let flags = read_u16_le(&raw, 6);
    let frames = read_u32_le(&raw, 12);
    let num_channels = read_u16_le(&raw, 20) as usize;
    let num_buses = read_u16_le(&raw, 22);
    let num_events = read_u32_le(&raw, 24) as usize;
    let num_automations = read_u32_le(&raw, 28);

    let mut channels = Vec::with_capacity(num_channels);
    for index in 0..num_channels {
        let offset = HMP2_HEADER_BYTES + HMP2_CHANNEL_BYTES * index;
        channels.push(ChannelInfo {
            index,
            preset: read_u16_le(&raw, offset),
            gain: read_f32_le(&raw, offset + 4),
            pan: read_f32_le(&raw, offset + 8),
            cutoff_hz: 0.0,
            brightness: read_f32_le(&raw, offset + 12),
            space: read_f32_le(&raw, offset + 16),
            punch: read_f32_le(&raw, offset + 20),
            tune_semitones: read_f32_le(&raw, offset + 48),
        });
    }

    let events_base = HMP2_HEADER_BYTES + HMP2_CHANNEL_BYTES * num_channels + HMP2_FX_BYTES;
    let mut events = Vec::with_capacity(num_events);
    for i in 0..num_events {
        let offset = events_base + HMP2_EVENT_BYTES * i;
        events.push(EventInfo {
            offset,
            channel: read_u16_le(&raw, offset + 16) as usize,
            preset_override: read_u16_le(&raw, offset + 18),
        });
    }

    Ok(ParsedHmp2 {
        version,
        flags,
        frames,
        channels,
        events,
        raw,
        num_buses,
        num_automations,
    })
}

struct SubsetChannelMeta {
    subset_index: usize,
    source_index: usize,
    preset: u16,
}

struct SubsetV1 {
    name: &'static str,
    buffer: Vec<u8>,
    sha256: String,
    frames: u32,
    channels: Vec<SubsetChannelMeta>,
    event_count: usize,
}

fn build_subset_v1<F>(
    project: &ParsedHmp2,
    name: &'static str,
    predicate: F,
) -> Result<SubsetV1, String>
where
    F: Fn(u16) -> bool,
{
    let kept_channels: Vec<&ChannelInfo> = project
        .channels
        .iter()
        .filter(|ch| predicate(ch.preset))
        .collect();
    if kept_channels.is_empty() || kept_channels.len() > HMP2_MAX_CHANNELS {
        return Err(format!(
            "Subset \"{name}\" has invalid kept channel count: {}",
            kept_channels.len()
        ));
    }

    let mut channel_map = HashMap::with_capacity(kept_channels.len());
    for (new_idx, ch) in kept_channels.iter().enumerate() {
        channel_map.insert(ch.index, new_idx);
    }

    let mut kept_event_slices: Vec<[u8; HMP2_EVENT_BYTES]> = Vec::new();
    let mut prev_start: u32 = 0;
    for ev in &project.events {
        let Some(&new_ch) = channel_map.get(&ev.channel) else {
            continue;
        };
        let effective_preset = if ev.preset_override == 0xffff {
            project.channels[ev.channel].preset
        } else {
            ev.preset_override
        };
        if !predicate(effective_preset) {
            continue;
        }
        let mut slice = [0u8; HMP2_EVENT_BYTES];
        slice.copy_from_slice(&project.raw[ev.offset..ev.offset + HMP2_EVENT_BYTES]);
        let start_frame = read_u32_le(&slice, 0);
        if !kept_event_slices.is_empty() && start_frame < prev_start {
            return Err(format!(
                "Subset \"{name}\" event ordering violation: {start_frame} < {prev_start}"
            ));
        }
        prev_start = start_frame;
        write_u16_le(&mut slice, 16, new_ch as u16);
        kept_event_slices.push(slice);
    }

    if kept_event_slices.is_empty() || kept_event_slices.len() > HMP2_MAX_EVENTS {
        return Err(format!(
            "Subset \"{name}\" has invalid kept event count: {}",
            kept_event_slices.len()
        ));
    }

    let total_bytes = HMP2_HEADER_BYTES
        + HMP2_CHANNEL_BYTES * kept_channels.len()
        + HMP2_FX_BYTES
        + HMP2_EVENT_BYTES * kept_event_slices.len();
    let mut out = vec![0u8; total_bytes];

    out[0..4].copy_from_slice(b"HMP2");
    write_u16_le(&mut out, 4, 1);
    write_u16_le(&mut out, 6, (project.flags & 1) | 2);
    write_u32_le(&mut out, 8, total_bytes as u32);
    write_u32_le(&mut out, 12, project.frames);
    write_u32_le(&mut out, 16, HMP2_SAMPLE_RATE);
    write_u16_le(&mut out, 20, kept_channels.len() as u16);
    write_u16_le(&mut out, 22, 0);
    write_u32_le(&mut out, 24, kept_event_slices.len() as u32);
    write_u32_le(&mut out, 28, 0);

    let mut o = HMP2_HEADER_BYTES;
    for ch in &kept_channels {
        write_u16_le(&mut out, o, ch.preset);
        write_u16_le(&mut out, o + 2, 0);
        write_f32_le(&mut out, o + 4, ch.gain);
        write_f32_le(&mut out, o + 8, ch.pan);
        write_f32_le(&mut out, o + 12, ch.brightness);
        write_f32_le(&mut out, o + 16, ch.space);
        write_f32_le(&mut out, o + 20, ch.punch);
        write_f32_le(&mut out, o + 24, 0.0);
        write_f32_le(&mut out, o + 28, ch.cutoff_hz);
        write_f32_le(&mut out, o + 32, -1.0);
        write_f32_le(&mut out, o + 36, 0.0);
        write_f32_le(&mut out, o + 40, 0.0);
        write_f32_le(&mut out, o + 44, 0.0);
        write_f32_le(&mut out, o + 48, ch.tune_semitones);
        write_f32_le(&mut out, o + 52, 0.0);
        write_f32_le(&mut out, o + 56, 0.0);
        write_f32_le(&mut out, o + 60, 0.0);
        o += HMP2_CHANNEL_BYTES;
    }

    write_f32_le(&mut out, o, DEFAULT_FX_REVERB_TIME);
    write_f32_le(&mut out, o + 4, DEFAULT_FX_REVERB_DAMP);
    write_f32_le(&mut out, o + 8, DEFAULT_FX_REVERB_PREDELAY_MS);
    write_f32_le(&mut out, o + 12, 0.0);
    write_f32_le(&mut out, o + 16, DEFAULT_FX_DELAY_TIME_MS);
    write_f32_le(&mut out, o + 20, 0.0);
    write_f32_le(&mut out, o + 24, 0.0);
    write_f32_le(&mut out, o + 28, 0.0);
    write_f32_le(&mut out, o + 32, DEFAULT_FX_CHORUS_RATE);
    write_f32_le(&mut out, o + 36, 0.0);
    write_f32_le(&mut out, o + 40, 0.0);
    write_f32_le(&mut out, o + 44, 0.0);
    let master_offset = HMP2_HEADER_BYTES + HMP2_CHANNEL_BYTES * project.channels.len() + 48;
    out[o + 48..o + 64].copy_from_slice(&project.raw[master_offset..master_offset + 16]);
    o += HMP2_FX_BYTES;

    for slice in &kept_event_slices {
        out[o..o + HMP2_EVENT_BYTES].copy_from_slice(slice);
        o += HMP2_EVENT_BYTES;
    }

    if o != total_bytes {
        return Err(format!(
            "Subset \"{name}\" write cursor mismatch: {o} !== {total_bytes}"
        ));
    }

    let validation_code = validate_hmp2(&out);
    if validation_code != 0 {
        return Err(format!(
            "Subset \"{name}\" failed validate_hmp2 with code {validation_code}"
        ));
    }

    let sha256 = sha256_bytes(&out)?;
    let channels = kept_channels
        .iter()
        .enumerate()
        .map(|(subset_index, ch)| SubsetChannelMeta {
            subset_index,
            source_index: ch.index,
            preset: ch.preset,
        })
        .collect();

    Ok(SubsetV1 {
        name,
        buffer: out,
        sha256,
        frames: project.frames,
        channels,
        event_count: kept_event_slices.len(),
    })
}

struct SpikeMetrics {
    sha256: String,
    frames: u32,
    channels: usize,
    events: usize,
    stem: i32,
    warmup: usize,
    runs: usize,
    rtol: f64,
    atol: f64,
    rust_median_ms: f64,
    rust_p95_ms: f64,
    rust_peak: f64,
    blood_median_ms: f64,
    blood_p95_ms: f64,
    blood_peak: f64,
    ceiling: f64,
    max_abs: f64,
    max_rel: f64,
    over_tol: u64,
    total_samples: u64,
    non_finite: u64,
}

fn parse_finite_f64(s: &str) -> Option<f64> {
    let v: f64 = s.parse().ok()?;
    v.is_finite().then_some(v)
}

fn parse_decimal_f64(s: &str) -> Option<f64> {
    if s.is_empty() {
        return None;
    }
    let mut parts = s.split('.');
    let int_part = parts.next()?;
    if int_part.is_empty() || !int_part.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    if let Some(frac) = parts.next()
        && (frac.is_empty() || !frac.bytes().all(|b| b.is_ascii_digit()))
    {
        return None;
    }
    if parts.next().is_some() {
        return None;
    }
    parse_finite_f64(s)
}

fn parse_ascii_u64(s: &str) -> Option<u64> {
    if s.is_empty() || !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    s.parse().ok()
}

fn parse_ascii_i32(s: &str) -> Option<i32> {
    let digits = s.strip_prefix('-').unwrap_or(s);
    if digits.is_empty() || !digits.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    s.parse().ok()
}

fn is_lower_sha256(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn parse_engine_timing_line(line: &str, prefix: &str) -> Option<(f64, f64)> {
    let rest = line.strip_prefix(prefix)?;
    let tokens: Vec<&str> = rest.split_whitespace().collect();
    if tokens.len() != 4 || tokens[1] != "ms" || tokens[3] != "ms" {
        return None;
    }
    let median = parse_decimal_f64(tokens[0].strip_prefix("median=")?)?;
    let p95 = parse_decimal_f64(tokens[2].strip_prefix("p95=")?)?;
    Some((median, p95))
}

fn parse_spike_bench_output(stdout: &str, expected_sha: &str) -> Result<SpikeMetrics, String> {
    let normalized = stdout.replace("\r\n", "\n");
    let mut sha256: Option<String> = None;
    let mut cfg: Option<(u32, usize, usize, i32, usize, usize, f64, f64)> = None;
    let mut rust_timing: Option<(f64, f64)> = None;
    let mut blood_timing: Option<(f64, f64)> = None;
    let mut numerics: Option<(f64, f64, u64, u64, u64)> = None;
    let mut peaks: Option<(f64, f64, f64)> = None;

    for line in normalized.lines() {
        if sha256.is_none()
            && let Some(rest) = line.strip_prefix("HMP2 sha256:")
            && let Some(token) = rest.split_whitespace().next()
            && is_lower_sha256(token)
        {
            sha256 = Some(token.to_string());
            continue;
        }
        if cfg.is_none()
            && let Some(rest) = line.strip_prefix("config:")
        {
            let tokens: Vec<&str> = rest.split_whitespace().collect();
            if tokens.len() == 8 {
                let parsed = (|| -> Option<_> {
                    let frames =
                        u32::try_from(parse_ascii_u64(tokens[0].strip_prefix("frames=")?)?).ok()?;
                    let channels =
                        usize::try_from(parse_ascii_u64(tokens[1].strip_prefix("channels=")?)?)
                            .ok()?;
                    let events =
                        usize::try_from(parse_ascii_u64(tokens[2].strip_prefix("events=")?)?)
                            .ok()?;
                    let stem = parse_ascii_i32(tokens[3].strip_prefix("stem=")?)?;
                    let warmup =
                        usize::try_from(parse_ascii_u64(tokens[4].strip_prefix("warmup=")?)?)
                            .ok()?;
                    let runs =
                        usize::try_from(parse_ascii_u64(tokens[5].strip_prefix("runs=")?)?).ok()?;
                    let rtol = parse_finite_f64(tokens[6].strip_prefix("rtol=")?)?;
                    let atol = parse_finite_f64(tokens[7].strip_prefix("atol=")?)?;
                    Some((frames, channels, events, stem, warmup, runs, rtol, atol))
                })();
                if parsed.is_some() {
                    cfg = parsed;
                    continue;
                }
            }
        }
        if rust_timing.is_none()
            && let Some(v) = parse_engine_timing_line(line, "Rust:")
        {
            rust_timing = Some(v);
            continue;
        }
        if blood_timing.is_none()
            && let Some(v) = parse_engine_timing_line(line, "Blood:")
        {
            blood_timing = Some(v);
            continue;
        }
        if numerics.is_none()
            && let Some(rest) = line.strip_prefix("numerica:")
        {
            let tokens: Vec<&str> = rest.split_whitespace().collect();
            if tokens.len() == 4 {
                let parsed = (|| -> Option<_> {
                    let max_abs = parse_finite_f64(tokens[0].strip_prefix("max_abs=")?)?;
                    let max_rel = parse_finite_f64(tokens[1].strip_prefix("max_rel=")?)?;
                    let tol = tokens[2].strip_prefix("oltre_tolleranza=")?;
                    let (over_s, total_s) = tol.split_once('/')?;
                    let over_tol = parse_ascii_u64(over_s)?;
                    let total_samples = parse_ascii_u64(total_s)?;
                    let non_finite = parse_ascii_u64(tokens[3].strip_prefix("non_finiti=")?)?;
                    Some((max_abs, max_rel, over_tol, total_samples, non_finite))
                })();
                if parsed.is_some() {
                    numerics = parsed;
                    continue;
                }
            }
        }
        if peaks.is_none()
            && let Some(rest) = line.strip_prefix("Rust peak=")
        {
            let tokens: Vec<&str> = rest.split_whitespace().collect();
            if tokens.len() == 4 && tokens[1] == "Blood" {
                let parsed = (|| -> Option<_> {
                    let rust_peak = parse_finite_f64(tokens[0])?;
                    let blood_peak = parse_finite_f64(tokens[2].strip_prefix("peak=")?)?;
                    let ceiling = parse_finite_f64(tokens[3].strip_prefix("ceiling=")?)?;
                    Some((rust_peak, blood_peak, ceiling))
                })();
                if parsed.is_some() {
                    peaks = parsed;
                }
            }
        }
    }

    let (
        Some(sha256),
        Some(cfg),
        Some(rust_timing),
        Some(blood_timing),
        Some(numerics),
        Some(peaks),
    ) = (sha256, cfg, rust_timing, blood_timing, numerics, peaks)
    else {
        return Err(format!(
            "Failed to parse rust-dsp-spike bench output:\n{normalized}"
        ));
    };

    if sha256 != expected_sha {
        return Err(format!(
            "SHA-256 mismatch: expected={expected_sha} spike={sha256}"
        ));
    }

    Ok(SpikeMetrics {
        sha256,
        frames: cfg.0,
        channels: cfg.1,
        events: cfg.2,
        stem: cfg.3,
        warmup: cfg.4,
        runs: cfg.5,
        rtol: cfg.6,
        atol: cfg.7,
        rust_median_ms: rust_timing.0,
        rust_p95_ms: rust_timing.1,
        rust_peak: peaks.0,
        blood_median_ms: blood_timing.0,
        blood_p95_ms: blood_timing.1,
        blood_peak: peaks.1,
        ceiling: peaks.2,
        max_abs: numerics.0,
        max_rel: numerics.1,
        over_tol: numerics.2,
        total_samples: numerics.3,
        non_finite: numerics.4,
    })
}

fn assert_no_nul(value: &OsStr, label: &str) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        if value.is_empty() || value.as_bytes().contains(&0) {
            return Err(format!("Invalid path for {label}"));
        }
    }
    #[cfg(not(unix))]
    {
        if value.is_empty() || value.to_string_lossy().contains('\0') {
            return Err(format!("Invalid path for {label}"));
        }
    }
    Ok(())
}

fn normalize_path(path: PathBuf) -> PathBuf {
    let mut out = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn resolve_path_env(name: &str, fallback: PathBuf) -> Result<PathBuf, String> {
    let Some(raw) = env::var_os(name) else {
        return Ok(fallback);
    };
    if raw.is_empty() {
        return Ok(fallback);
    }
    assert_no_nul(&raw, name)?;
    let path = PathBuf::from(raw);
    let abs = if path.is_absolute() {
        path
    } else {
        env::current_dir()
            .map_err(|e| format!("Failed to read current directory: {e}"))?
            .join(path)
    };
    Ok(normalize_path(abs))
}

fn parse_positive_int_env(
    name: &str,
    fallback: usize,
    min: usize,
    max: usize,
) -> Result<usize, String> {
    let Some(raw_os) = env::var_os(name) else {
        return Ok(fallback);
    };
    if raw_os.is_empty() {
        return Ok(fallback);
    }
    let raw = raw_os.to_string_lossy();
    if !raw.bytes().all(|b| b.is_ascii_digit()) {
        return Err(format!(
            "{name} must be an integer in [{min}, {max}], got {raw:?}"
        ));
    }
    let n: usize = raw
        .parse()
        .map_err(|_| format!("{name} must be in [{min}, {max}], got {raw}"))?;
    if n < min || n > max {
        return Err(format!("{name} must be in [{min}, {max}], got {raw}"));
    }
    Ok(n)
}

fn assert_file_readable(path: &Path, label: &str) -> Result<(), String> {
    let meta =
        fs::metadata(path).map_err(|e| format!("{label} not found: {} ({e})", path.display()))?;
    if !meta.is_file() {
        return Err(format!("{label} is not a regular file: {}", path.display()));
    }
    File::open(path).map_err(|e| format!("{label} is not accessible: {} ({e})", path.display()))?;
    Ok(())
}

fn assert_file_executable(path: &Path, label: &str) -> Result<(), String> {
    let meta =
        fs::metadata(path).map_err(|e| format!("{label} not found: {} ({e})", path.display()))?;
    if !meta.is_file() {
        return Err(format!("{label} is not a regular file: {}", path.display()));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if meta.permissions().mode() & 0o111 == 0 {
            return Err(format!(
                "{label} is not accessible: {} (not executable)",
                path.display()
            ));
        }
    }
    Ok(())
}

fn parse_sha256sum_output(stdout: &str, label: &str) -> Result<String, String> {
    let digest = stdout
        .split_whitespace()
        .next()
        .ok_or_else(|| format!("sha256sum produced empty output for {label}"))?;
    let lower = digest.to_ascii_lowercase();
    if !is_lower_sha256(&lower) {
        return Err(format!(
            "Unexpected sha256sum output for {label}: {stdout:?}"
        ));
    }
    Ok(lower)
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let file = File::open(path)
        .map_err(|e| format!("Failed to open {} for sha256sum: {e}", path.display()))?;
    let output = Command::new("sha256sum")
        .stdin(Stdio::from(file))
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("Failed to execute sha256sum: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "sha256sum failed for {}: {}",
            path.display(),
            stderr.trim()
        ));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_sha256sum_output(&stdout, &path.display().to_string())
}

fn sha256_bytes(bytes: &[u8]) -> Result<String, String> {
    let mut child = Command::new("sha256sum")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to execute sha256sum: {e}"))?;

    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Failed to open sha256sum stdin".to_string())?;
    let write_res = std::thread::scope(|s| {
        let writer = s.spawn(move || stdin.write_all(bytes));
        let output = child.wait_with_output();
        let write = writer
            .join()
            .unwrap_or_else(|_| Err(std::io::Error::other("sha256sum writer panicked")));
        (write, output)
    });

    let (write_result, output_result) = write_res;
    let output = output_result.map_err(|e| format!("Failed to wait for sha256sum: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!("sha256sum failed: {}", stderr.trim()));
    }
    if let Err(e) = write_result {
        return Err(format!("Failed to write bytes to sha256sum: {e}"));
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_sha256sum_output(&stdout, "buffer")
}

fn run_command(binary: &Path, args: &[&OsStr], cwd: &Path, label: &str) -> Result<String, String> {
    let output = Command::new(binary)
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|e| format!("{label} failed to execute ({}): {e}", binary.display()))?;

    if !output.status.success() {
        #[cfg(unix)]
        {
            use std::os::unix::process::ExitStatusExt;
            if let Some(sig) = output.status.signal() {
                return Err(format!("{label} terminated by signal {sig}"));
            }
        }
        let code = output
            .status
            .code()
            .map_or_else(|| "unknown".to_string(), |c| c.to_string());
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let detail = [stderr, stdout]
            .into_iter()
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n");
        return if detail.is_empty() {
            Err(format!("{label} exited with code {code}"))
        } else {
            Err(format!("{label} exited with code {code}\n{detail}"))
        };
    }

    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

struct TempDirGuard {
    path: PathBuf,
}

impl TempDirGuard {
    fn create(prefix: &str) -> Result<Self, String> {
        let base = env::temp_dir();
        let pid = std::process::id();
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        for attempt in 0..64u32 {
            let candidate = base.join(format!("{prefix}{pid}-{nanos}-{attempt}"));
            let mut builder = DirBuilder::new();
            #[cfg(unix)]
            {
                use std::os::unix::fs::DirBuilderExt;
                builder.mode(0o700);
            }
            match builder.create(&candidate) {
                Ok(()) => return Ok(Self { path: candidate }),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(format!("Failed to create temporary directory: {e}")),
            }
        }
        Err("Failed to create unique temporary directory after 64 attempts".to_string())
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.path);
    }
}

fn host_platform() -> &'static str {
    env::consts::OS
}

fn host_arch() -> &'static str {
    match env::consts::ARCH {
        "aarch64" => "arm64",
        "x86_64" => "x64",
        other => other,
    }
}

fn detect_cpu_model() -> String {
    if let Ok(output) = Command::new("lscpu")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        && output.status.success()
    {
        let stdout = String::from_utf8_lossy(&output.stdout);
        for line in stdout.lines() {
            if let Some((key, val)) = line.split_once(':')
                && key.trim().eq_ignore_ascii_case("Model name")
            {
                let trimmed = val.trim();
                if !trimmed.is_empty() {
                    return trimmed.to_string();
                }
            }
        }
    }
    if let Ok(cpuinfo) = fs::read_to_string("/proc/cpuinfo") {
        for wanted in ["model name", "Hardware", "Model"] {
            for line in cpuinfo.lines() {
                if let Some((key, val)) = line.split_once(':')
                    && key.trim().eq_ignore_ascii_case(wanted)
                {
                    let trimmed = val.trim();
                    if !trimmed.is_empty() {
                        return trimmed.to_string();
                    }
                }
            }
        }
    }
    "unknown".to_string()
}

fn detect_rustc_version() -> Option<String> {
    let output = Command::new("rustc")
        .arg("--version")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let version = String::from_utf8_lossy(&output.stdout).trim().to_string();
    (!version.is_empty()).then_some(version)
}

fn run() -> Result<(), String> {
    let platform = host_platform();
    let arch = host_arch();
    if platform != "linux" || arch != "arm64" {
        eprintln!("warning: target platform is linux/arm64, running on {platform}/{arch}");
    }

    let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
    let repo_root = manifest_dir
        .parent()
        .ok_or_else(|| "Failed to resolve repository root from CARGO_MANIFEST_DIR".to_string())?;
    let example_path = repo_root.join("examples").join("v2-headless.js");
    let default_hem_bin = repo_root.join("rust/target/release/hem");
    let default_blood_lib = repo_root.join("rust/target/engine-native/libhem_engine.so");
    let default_spike_bin = repo_root
        .join("spikes")
        .join("rust-dsp")
        .join("target")
        .join("release")
        .join("rust-dsp-spike");

    let hem_bin = resolve_path_env("HEM_BIN", default_hem_bin)?;
    let blood_lib = resolve_path_env("BLOOD_LIB", default_blood_lib)?;
    let spike_bin = resolve_path_env("SPIKE_BIN", default_spike_bin)?;
    let runs = parse_positive_int_env("RUNS", DEFAULT_RUNS, 1, MAX_RUNS)?;
    let warmup = DEFAULT_WARMUP.min(MAX_WARMUP);

    assert_file_readable(&example_path, "example project")?;
    assert_file_executable(&hem_bin, "HEM_BIN")?;
    assert_file_readable(&blood_lib, "BLOOD_LIB")?;
    assert_file_executable(&spike_bin, "SPIKE_BIN")?;

    let blood_sha256 = sha256_file(&blood_lib)?;
    let spike_sha256 = sha256_file(&spike_bin)?;
    let tmp_dir = TempDirGuard::create("hemiola-bench-headless-")?;

    let packed_path = tmp_dir.path.join("v2-headless.hmp2");
    run_command(
        &hem_bin,
        &[
            OsStr::new("pack"),
            example_path.as_os_str(),
            OsStr::new("-o"),
            packed_path.as_os_str(),
        ],
        repo_root,
        "hem pack",
    )?;
    assert_file_readable(&packed_path, "packed HMP2")?;

    let packed_raw =
        fs::read(&packed_path).map_err(|e| format!("Failed to read packed HMP2: {e}"))?;
    let packed_bytes = packed_raw.len();
    let source_sha256 = sha256_bytes(&packed_raw)?;
    let project = parse_hmp2(packed_raw)?;

    let subsets = [
        build_subset_v1(&project, "fm", is_fm_preset)?,
        build_subset_v1(&project, "pluck", is_pluck_preset)?,
        build_subset_v1(&project, "combined", is_supported_preset)?,
    ];

    let warmup_str = warmup.to_string();
    let runs_str = runs.to_string();
    let mut results = Vec::with_capacity(subsets.len());

    for subset in &subsets {
        let subset_path = tmp_dir.path.join(format!("subset-{}.hmp2", subset.name));
        fs::write(&subset_path, &subset.buffer)
            .map_err(|e| format!("Failed to write subset {}: {e}", subset.name))?;
        let label = format!("rust-dsp-spike bench ({})", subset.name);
        let stdout = run_command(
            &spike_bin,
            &[
                OsStr::new("bench"),
                subset_path.as_os_str(),
                OsStr::new("--blood"),
                blood_lib.as_os_str(),
                OsStr::new("--stem"),
                OsStr::new("-1"),
                OsStr::new("--warmup"),
                OsStr::new(&warmup_str),
                OsStr::new("--runs"),
                OsStr::new(&runs_str),
            ],
            repo_root,
            &label,
        )?;
        let metrics = parse_spike_bench_output(&stdout, &subset.sha256)?;
        if metrics.total_samples == 0
            || metrics.non_finite != 0
            || metrics.blood_peak == 0.0
            || metrics.rust_peak == 0.0
        {
            return Err(format!("Invalid benchmark output for {}", subset.name));
        }
        let channels_json: Vec<_> = subset
            .channels
            .iter()
            .map(|ch| {
                json!({
                    "subsetIndex": ch.subset_index,
                    "sourceIndex": ch.source_index,
                    "preset": ch.preset,
                })
            })
            .collect();

        results.push(json!({
            "subset": subset.name,
            "channels": channels_json,
            "events": subset.event_count,
            "frames": subset.frames,
            "sha256": metrics.sha256,
            "config": {
                "frames": metrics.frames,
                "channels": metrics.channels,
                "events": metrics.events,
                "stem": metrics.stem,
                "warmup": metrics.warmup,
                "runs": metrics.runs,
                "rtol": metrics.rtol,
                "atol": metrics.atol,
            },
            "rust": {
                "medianMs": metrics.rust_median_ms,
                "p95Ms": metrics.rust_p95_ms,
                "peak": metrics.rust_peak,
            },
            "blood": {
                "medianMs": metrics.blood_median_ms,
                "p95Ms": metrics.blood_p95_ms,
                "peak": metrics.blood_peak,
            },
            "ceiling": metrics.ceiling,
            "numerics": {
                "maxAbs": metrics.max_abs,
                "maxRel": metrics.max_rel,
                "overTol": metrics.over_tol,
                "totalSamples": metrics.total_samples,
                "nonFinite": metrics.non_finite,
            },
        }));
    }

    let mut host = serde_json::Map::new();
    host.insert("platform".to_string(), json!(platform));
    host.insert("arch".to_string(), json!(arch));
    host.insert("cpu".to_string(), json!(detect_cpu_model()));
    if let Some(rustc) = detect_rustc_version() {
        host.insert("rustc".to_string(), json!(rustc));
    }

    let report = json!({
        "repoRoot": repo_root.display().to_string(),
        "example": example_path.display().to_string(),
        "env": {
            "hemBin": hem_bin.display().to_string(),
            "spikeBin": spike_bin.display().to_string(),
            "bloodLib": blood_lib.display().to_string(),
            "bloodSha256": blood_sha256,
            "spikeSha256": spike_sha256,
            "warmup": warmup,
            "runs": runs,
        },
        "host": host,
        "source": {
            "version": project.version,
            "sha256": source_sha256,
            "bytes": packed_bytes,
            "frames": project.frames,
            "channels": project.channels.len(),
            "buses": project.num_buses,
            "events": project.events.len(),
            "automations": project.num_automations,
        },
        "benchmarks": results,
    });

    let serialized = serde_json::to_string_pretty(&report)
        .map_err(|e| format!("Failed to serialize report: {e}"))?;
    println!("{serialized}");
    Ok(())
}

fn main() {
    if let Err(err) = run() {
        eprintln!("bench-headless failed: {err}");
        std::process::exit(1);
    }
}

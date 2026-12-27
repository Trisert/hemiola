//! Session store: compiled songs, snapshots (source+song), rollback-on-failure, PCM cache.
mod edit;
mod compact;
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::engine::{render_cached, render_song, round2, round4, write_wav, write_wav_channels, ENGINE_SR};
use crate::song::{compile_song, compile_session};

const MAX_SOURCE_BYTES: usize = 1024 * 1024;
const MAX_SESSIONS: usize = 64;
const MAX_SNAPSHOTS_PER_SESSION: usize = 16;
const MAX_SNAPSHOT_BYTES: usize = 32 * 1024 * 1024;
const MAX_RENDER_SECONDS: f64 = 900.0;
const MAX_CACHE_BYTES: usize = 128 * 1024 * 1024;

#[derive(Clone)]
pub struct Snapshot {
    pub id: String,
    pub label: String,
    pub created_at: String,
    pub rev: u64,
    pub source: String,
    pub song: Value,
    pub ir: Option<Value>,
    pub compile_ms: f64,
}

pub struct Session {
    pub name: String,
    pub source: String,
    pub song: Value,
    pub ir: Option<Value>,
    pub compile_ms: f64,
    pub rev: u64,
    pub updated_at: String,
    pub snapshots: Vec<Snapshot>,
    pub next_snap: u64,
    pub pcm_cache: Option<Vec<f32>>,
    pub pcm_stats: Option<Value>,
    pub pcm_stem: Option<i32>,
    pcm_key: Option<blake3::Hash>,
}

pub struct Store {
    pub sessions: BTreeMap<String, Session>,
    snapshot_bytes: usize,
    cache_bytes: usize,
    premaster: crate::engine::Premaster,
}

pub(crate) fn now_iso() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // Civil date from days since 1970-01-01 (Howard Hinnant algorithm).
    let days = (secs / 86400) as i64;
    let rem = secs % 86400;
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = (z - era * 146097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z",
        year,
        m,
        d,
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60
    )
}

fn sha256_hex(data: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];
    let bit_len = (data.len() as u64) * 8;
    let mut msg = data.to_vec();
    msg.push(0x80);
    while msg.len() % 64 != 56 { msg.push(0); }
    msg.extend_from_slice(&bit_len.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([chunk[i * 4], chunk[i * 4 + 1], chunk[i * 4 + 2], chunk[i * 4 + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hval) =
            (h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7]);
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hval.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);
            hval = g; g = f; f = e; e = d.wrapping_add(temp1);
            d = c; c = b; b = a; a = temp1.wrapping_add(temp2);
        }
        h[0] = h[0].wrapping_add(a); h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c); h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e); h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g); h[7] = h[7].wrapping_add(hval);
    }
    h.iter().map(|x| format!("{x:08x}")).collect()
}

fn hash_source(source: &str) -> String {
    sha256_hex(source.as_bytes())[..12].to_string()
}

fn round3(v: f64) -> f64 {
    (v * 1000.0).round() / 1000.0
}

fn track_counts(song: &Value) -> Map<String, Value> {
    let mut counts: BTreeMap<String, usize> = BTreeMap::new();
    if let Some(events) = song.get("events").and_then(Value::as_array) {
        for ev in events {
            let track = ev.get("track").and_then(Value::as_str).unwrap_or("track");
            *counts.entry(track.to_string()).or_default() += 1;
        }
    }
    let mut map = Map::new();
    for (k, v) in counts {
        map.insert(k, json!(v));
    }
    map
}

fn compile_error_value(err: &crate::song::CompileError) -> Value {
    let location = match err.location {
        Some((line, column)) => json!({ "line": line, "column": column }),
        None => Value::Null,
    };
    json!({
        "kind": err.kind,
        "message": err.message,
        "location": location,
        "rolledBack": true,
        "stateUnchanged": true,
    })
}

impl Store {
    pub fn new() -> Self {
        Store { sessions: BTreeMap::new(), snapshot_bytes: 0, cache_bytes: 0, premaster: Default::default() }
    }

    fn check_capacity(&self, name:&str) -> Result<(), String> {
        if name.trim().is_empty() || name.len()>128 {return Err("session name must be 1..128 bytes".into());}
        if !self.sessions.contains_key(name) && self.sessions.len() >= MAX_SESSIONS {return Err("session limit exceeded".into());}
        Ok(())
    }

    fn check_project_budget(&self, name:&str, source:&str, song:&Value, ir:Option<&Value>) -> Result<(),String> {
        // Bound retained serialized project data independently of the PCM and snapshot budgets.
        fn size(src:&str, song:&Value, ir:Option<&Value>) -> usize {
            src.len()+song.to_string().len()+ir.map_or(0,|v| v.to_string().len())
        }
        let total = self.sessions.values().filter(|s|s.name!=name).map(|s|size(&s.source,&s.song,s.ir.as_ref())).sum::<usize>();
        if total + size(source,song,ir) > 64*1024*1024 {return Err("global project budget exceeded".into());}
        Ok(())
    }

    fn ensure_impl(&mut self, name: &str, demo_path: &Path) -> Result<(), String> {
        self.check_capacity(name)?;
        if self.sessions.contains_key(name) {
            return Ok(());
        }
        if self.sessions.len() >= MAX_SESSIONS {
            return Err(format!("session limit exceeded ({MAX_SESSIONS})"));
        }
        let source = fs::read_to_string(demo_path)
            .map_err(|e| format!("read {}: {e}", demo_path.display()))?;
        let t0 = std::time::Instant::now();
        let song = compile_song(&source)?;
        self.check_project_budget(name,&source,&song,None)?;
        let compile_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let now = now_iso();
        let session = Session {
            name: name.to_string(),
            source,
            song,
            ir: None,
            compile_ms,
            rev: 1,
            updated_at: now,
            snapshots: Vec::new(),
            next_snap: 1,
            pcm_cache: None,
            pcm_stats: None,
            pcm_stem: None, pcm_key: None,
        };
        self.sessions.insert(name.to_string(), session);
        Ok(())
    }

    pub fn ensure_session(&mut self, name: &str, demo_path: &Path) -> Result<(), String> {
        self.ensure_impl(name, demo_path)
    }

    fn snapshots_json(s: &Session) -> Value {
        Value::Array(
            s.snapshots
                .iter()
                .map(|x| {
                    json!({
                        "id": x.id,
                        "label": x.label,
                        "createdAt": x.created_at,
                        "rev": x.rev,
                        "events": x.song.get("events").and_then(Value::as_array).map(Vec::len).unwrap_or(0),
                    })
                })
                .collect(),
        )
    }

    fn status_of(s: &Session) -> Value {
        let mut out = json!({
            "name": s.name,
            "title": s.song.get("title").cloned().unwrap_or(Value::Null),
            "tempo": s.song.get("tempo").cloned().unwrap_or(Value::Null),
            "durationSec": s.song.get("durationSec").cloned().unwrap_or(Value::Null),
            "events": s.song.get("events").and_then(Value::as_array).map(Vec::len).unwrap_or(0),
            "tracks": track_counts(&s.song),
            "rev": s.rev,
            "sourceHash": hash_source(&s.source),
            "sourceBytes": s.source.len(),
            "compileMs": round2(s.compile_ms),
            "updatedAt": s.updated_at,
            "snapshots": Self::snapshots_json(s),
        });
        if let Some(ir) = &s.ir {
            out["capabilities"] = crate::render_plan::capabilities(ir);
        }
        out
    }

    pub fn status(&mut self, name: &str, demo_path: &Path) -> Result<Value, String> {
        self.ensure_impl(name, demo_path)?;
        Ok(Self::status_of(self.sessions.get(name).unwrap()))
    }

    pub fn source(&mut self, name: &str, demo_path: &Path) -> Result<Value, String> {
        self.ensure_impl(name, demo_path)?;
        let s = self.sessions.get(name).unwrap();
        Ok(json!({ "name": s.name, "source": s.source }))
    }

    pub fn reset(&mut self, name: &str, demo_path: &Path) -> Result<Value, String> {
        self.check_capacity(name)?;
        let source = fs::read_to_string(demo_path)
            .map_err(|e| format!("read {}: {e}", demo_path.display()))?;
        let t0 = std::time::Instant::now();
        let song = compile_song(&source)?;
        self.check_project_budget(name,&source,&song,None)?;
        let compile_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let now = now_iso();
        let (snapshots, next_snap) = self
            .sessions
            .get(name)
            .map(|s| (s.snapshots.clone(), s.next_snap))
            .unwrap_or((Vec::new(), 1));
        let session = Session {
            name: name.to_string(),
            source,
            song,
            ir: None,
            compile_ms,
            rev: self.sessions.get(name).map_or(1,|s| s.rev+1),
            updated_at: now,
            snapshots,
            next_snap,
            pcm_cache: None,
            pcm_stats: None,
            pcm_stem: None, pcm_key: None,
        };
        self.sessions.insert(name.to_string(), session);
        let mut out = Self::status_of(self.sessions.get(name).unwrap());
        if let Some(obj) = out.as_object_mut() {
            obj.insert("reset".into(), json!(true));
        }
        Ok(out)
    }

    pub fn script(&mut self, name: &str, source: &str, demo_path: &Path) -> Result<Value, String> {
        self.script_if_match(name, source, None, None, demo_path)
    }

    pub fn script_if_match(&mut self, name: &str, source: &str, rev: Option<u64>, source_hash: Option<&str>, demo_path: &Path) -> Result<Value, String> {
        self.apply_script(name,source,rev,source_hash,demo_path,false)
    }

    fn apply_script(&mut self, name:&str, source:&str, rev:Option<u64>, source_hash:Option<&str>, demo_path:&Path, strict:bool)->Result<Value,String>{
        let _ = demo_path;
        self.check_capacity(name)?;
        if rev.is_some() || source_hash.is_some() {
            if !self.sessions.contains_key(name) {return Err("session does not exist".into());}
            let current = Self::status_of(self.sessions.get(name).unwrap());
            if rev.is_some_and(|v| current["rev"].as_u64() != Some(v))
                || source_hash.is_some_and(|v| current["sourceHash"].as_str() != Some(v))
            {
                return Err("Session changed. Reload the latest revision before applying edits.".into());
            }
        }
        if source.len() > MAX_SOURCE_BYTES {
            return Err(format!("source exceeds {MAX_SOURCE_BYTES} byte limit"));
        }
        if source.trim().is_empty() {
            return Err(json!({"kind":"ExecutionFailure","message":"source is required","location":null,"rolledBack":true,"stateUnchanged":true}).to_string());
        }
        // Staged execution: compile BEFORE mutating/creating session state (rollback-on-failure).
        crate::render_plan::sampler::reuse::ensure();
        let t0 = std::time::Instant::now();
        let (song, ir) = match compile_session(source) {
            Ok(s) => s,
            Err(e) => return Err(compile_error_value(&e).to_string()),
        };
        if strict && let Some(project)=&ir {
            let caps=crate::render_plan::capabilities(project);
            if caps["ignored"].as_array().is_some_and(|a|!a.is_empty()){return Err(format!("Unsupported controls: {}",caps["ignored"]));}
        }
        let compile_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let now = now_iso();
        self.check_project_budget(name,source,&song,ir.as_ref())?;
        if let Some(s) = self.sessions.get_mut(name) {
            s.source = source.to_string();
            s.song = song;
            s.ir = ir;
            s.compile_ms = compile_ms;
            s.rev += 1;
            s.updated_at = now;
            // V2 PCM remains eligible only after comparing the complete new plan.
            if s.ir.is_none() || s.pcm_key.is_none() {
                s.pcm_cache = None;
                s.pcm_stats = None;
                s.pcm_stem = None;
                s.pcm_key = None;
            }
        } else {
            if self.sessions.len() >= MAX_SESSIONS {
                return Err(format!("session limit exceeded ({MAX_SESSIONS})"));
            }
            // Node creates a fresh session (rev 1) then bumps rev => rev 2.
            let session = Session {
                name: name.to_string(),
                source: source.to_string(),
                song,
                ir,
                compile_ms,
                rev: 2,
                updated_at: now,
                snapshots: Vec::new(),
                next_snap: 1,
                pcm_cache: None,
                pcm_stats: None,
                pcm_stem: None, pcm_key: None,
            };
            self.sessions.insert(name.to_string(), session);
        }
        let mut out = Self::status_of(self.sessions.get(name).unwrap());
        if let Some(obj) = out.as_object_mut() {
            obj.insert("applied".into(), json!(true));
        }
        Ok(out)
    }

    pub fn events(&mut self, name: &str, format: &str, demo_path: &Path) -> Result<Value, String> {
        self.ensure_impl(name, demo_path)?;
        let s = self.sessions.get(name).unwrap();
        if format == "json" {
            return Ok(json!({ "name": s.name, "song": s.song }));
        }
        let events = s.song.get("events").and_then(Value::as_array).cloned().unwrap_or_default();
        let first: Vec<Value> = events.iter().take(8).cloned().collect();
        Ok(json!({
            "name": s.name,
            "title": s.song.get("title").cloned().unwrap_or(Value::Null),
            "tempo": s.song.get("tempo").cloned().unwrap_or(Value::Null),
            "durationSec": s.song.get("durationSec").cloned().unwrap_or(Value::Null),
            "events": events.len(),
            "tracks": track_counts(&s.song),
            "first": first,
        }))
    }

    pub fn render(&mut self, name: &str, out: &str, demo_path: &Path) -> Result<Value, String> {
        self.render_stem(name, out, None, demo_path)
    }

    pub fn render_stem(&mut self, name: &str, out: &str, stem: Option<i32>, demo_path: &Path) -> Result<Value, String> {
        self.render_stem_with_diagnostics(name, out, stem, demo_path, true)
    }

    /// Render a session (or single v2 stem) to WAV. When `include_diagnostics` is true,
    /// attaches a compact additive `renderDiagnostics` object without source text or new paths.
    pub fn render_stem_with_diagnostics(
        &mut self,
        name: &str,
        out: &str,
        stem: Option<i32>,
        demo_path: &Path,
        include_diagnostics: bool,
    ) -> Result<Value, String> {
        if out.trim().is_empty() {
            return Err("out path is required".into());
        }
        self.ensure_impl(name, demo_path)?;
        if stem.is_some_and(|s| s < -1) { return Err("stem must be -1 (master) or a non-negative channel index".into()); }
        let is_v2 = self.sessions.get(name).unwrap().ir.is_some();
        if !is_v2 && stem.is_some() {return Err("stem requires a v2 project".into());}
        let render_stem = if is_v2 { stem.unwrap_or(-1) } else { -1 };
        let duration = self.sessions.get(name).unwrap().song.get("durationSec").and_then(Value::as_f64).unwrap_or(0.0);
        if !duration.is_finite() || duration <= 0.0 || duration > MAX_RENDER_SECONDS {
            return Err(format!("render duration must be in (0, {MAX_RENDER_SECONDS}] seconds"));
        }
        let t0 = std::time::Instant::now();
        // Ensure cache exists.
        // A sample file can change without a new source revision.
        crate::render_plan::sampler::reuse::begin();
        let packed = self.sessions[name].ir.as_ref().map(crate::render_plan::pack_project).transpose()?;
        let key = packed.as_deref().map(blake3::hash);
        let cache_hit = key == self.sessions[name].pcm_key
            && self.sessions.get(name).unwrap().pcm_cache.is_some()
            && self.sessions.get(name).unwrap().pcm_stem == Some(render_stem);
        let prepare_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let packed_bytes = packed.as_deref().map_or(0, |b| b.len());
        let rendered_ms;
        let render_call_ms;
        let mut evicted_entries = 0usize;
        let mut channels = if is_v2 { 2u16 } else { 1u16 };
        let mut sample_rate = ENGINE_SR;
        if !cache_hit {
            let t_render = std::time::Instant::now();
            let current = &self.sessions[name];
            let rendered = if let Some(bytes) = packed.as_deref() {
                render_cached(bytes, render_stem, Some(&mut self.premaster))?
            } else {
                render_song(&current.song)?
            };
            render_call_ms = t_render.elapsed().as_secs_f64() * 1000.0;
            let needed = rendered.pcm.len() * 4;
            self.cache_bytes = self.sessions.iter().filter(|(id,_)|id.as_str()!=name)
                .filter_map(|(_,s)|s.pcm_cache.as_ref()).map(|pcm|pcm.len()*4).sum();
            if needed <= MAX_CACHE_BYTES {
                for (id, cached) in &mut self.sessions {
                    if self.cache_bytes + needed <= MAX_CACHE_BYTES {break;}
                    if id != name && let Some(pcm) = cached.pcm_cache.take() {
                        self.cache_bytes -= pcm.len()*4;
                        cached.pcm_stats = None;
                        cached.pcm_stem = None;
                        evicted_entries += 1;
                    }
                }
            }
            channels = rendered.channels;
            sample_rate = rendered.sr;
            rendered_ms = rendered.render_ms;
            let stats = json!({
                "frames": rendered.frames,
                "peak": round4(rendered.peak),
                "rms": round4(rendered.rms),
                "peakDb": rendered.peak_db.map(round2),
                "rmsDb": rendered.rms_db.map(round2),
                "silentPct": round2(rendered.silent_pct),
            });
            let s = self.sessions.get_mut(name).unwrap();
            self.cache_bytes = self.cache_bytes.saturating_add(rendered.pcm.len() * 4);
            s.pcm_key = key;
            s.pcm_cache = Some(rendered.pcm);
            s.pcm_stats = Some(stats);
            s.pcm_stem = Some(render_stem);
        } else {
            rendered_ms = 0.0;
            render_call_ms = 0.0;
        }
        let (pcm_bytes, stats, out_path, write_ms) = {
            let s = self.sessions.get(name).unwrap();
            let pcm = s.pcm_cache.as_ref().unwrap();
            let out_path = std::path::PathBuf::from(out);
            let t_write = std::time::Instant::now();
            if is_v2 {
                write_wav_channels(&out_path, pcm, sample_rate, channels)?;
            } else {
                write_wav(&out_path, pcm, ENGINE_SR)?;
            }
            let write_ms = t_write.elapsed().as_secs_f64() * 1000.0;
            (pcm.len() * 4, s.pcm_stats.as_ref().unwrap().clone(), out_path, write_ms)
        };
        let abs = fs::canonicalize(&out_path).unwrap_or_else(|_| out_path.clone());
        let wav_bytes = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
        let total_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let premaster_reused = is_v2 && !cache_hit && self.premaster.reused;
        let pcm_stored = pcm_bytes <= MAX_CACHE_BYTES;
        if !pcm_stored {
            self.cache_bytes = self.cache_bytes.saturating_sub(pcm_bytes);
            let current = self.sessions.get_mut(name).unwrap();
            current.pcm_cache = None;
            current.pcm_stats = None;
            current.pcm_stem = None;
        }
        let pcm_store_bytes = self.cache_bytes;
        let s = self.sessions.get(name).unwrap();
        let mut result = json!({
            "name": s.name,
            "rev": s.rev,
            "title": s.song.get("title").cloned().unwrap_or(Value::Null),
            "tempo": s.song.get("tempo").cloned().unwrap_or(Value::Null),
            "durationSec": s.song.get("durationSec").cloned().unwrap_or(Value::Null),
            "events": s.song.get("events").and_then(Value::as_array).map(Vec::len).unwrap_or(0),
            "sampleRate": if is_v2 { sample_rate } else { ENGINE_SR },
            "channels": channels,
            "stem": if is_v2 { json!(render_stem) } else { Value::Null },
            "renderMs": round2(if cache_hit { total_ms } else { rendered_ms }),
            "wav": abs.display().to_string(),
            "wavBytes": wav_bytes,
            "cached": cache_hit,
            "premasterReused": premaster_reused,
        });
        if let (Some(obj), Some(st)) = (result.as_object_mut(), stats.as_object()) {
            for (k, v) in st {
                obj.insert(k.clone(), v.clone());
            }
        }
        if let Some(ir) = &s.ir {result["capabilities"] = crate::render_plan::capabilities(ir);}
        if include_diagnostics {
            let mut cache = json!({
                "pcm": if cache_hit { "hit" } else { "miss" },
                "pcmStored": pcm_stored,
                "pcmBytes": pcm_bytes,
                "pcmStoreBytes": pcm_store_bytes,
                "pcmEvicted": evicted_entries,
                "premaster": if !is_v2 || cache_hit || pcm_bytes / 4 > crate::engine::MAX_PREMASTER_SAMPLES {
                    "skipped"
                } else if premaster_reused {
                    "hit"
                } else {
                    "miss"
                },
            });
            if let (Some(cache_obj), Some(sc)) = (cache.as_object_mut(), crate::render_plan::sampler::reuse::stats()) {
                for (src_key, dst_key) in [
                    ("reused", "planesReused"),
                    ("built", "planesBuilt"),
                    ("decodedHits", "decodedHits"),
                    ("residentBytes", "sampleResidentBytes"),
                ] {
                    if let Some(v) = sc.get(src_key) {
                        cache_obj.insert(dst_key.into(), v.clone());
                    }
                }
                if let Some(sp) = sc.get("spectral").and_then(Value::as_object) {
                    let active = ["loads", "assetHits", "reused", "built", "transforms", "transformHits"]
                        .iter()
                        .any(|k| sp.get(*k).and_then(Value::as_u64).unwrap_or(0) > 0)
                        || sp.get("residentBytes").and_then(Value::as_u64).unwrap_or(0) > 0;
                    if active {
                        cache_obj.insert("spectral".into(), Value::Object(sp.clone()));
                    }
                }
            }
            result["renderDiagnostics"] = json!({
                "format": if is_v2 { "v2" } else { "v1" },
                "prepareMs": round3(prepare_ms),
                "renderMs": round3(render_call_ms),
                "dspMs": round3(rendered_ms),
                "writeMs": round3(write_ms),
                "totalMs": round3(total_ms),
                "packedBytes": packed_bytes,
                "cache": cache,
            });
        }
        Ok(result)
    }

    pub fn snapshot_save(&mut self, name: &str, label: &str, demo_path: &Path) -> Result<Value, String> {
        self.ensure_impl(name, demo_path)?;
        if self.sessions.get(name).unwrap().snapshots.len() >= MAX_SNAPSHOTS_PER_SESSION {
            return Err(format!("snapshot limit exceeded ({MAX_SNAPSHOTS_PER_SESSION})"));
        }
        if label.len()>256 || label.strip_prefix('s').is_some_and(|id|!id.is_empty() && id.bytes().all(|b|b.is_ascii_digit())) {
            return Err("snapshot labels must be <=256 bytes and cannot resemble snapshot IDs".into());
        }
        if !label.is_empty() && self.sessions[name].snapshots.iter().any(|snap| snap.label==label) {
            return Err("duplicate snapshot label".into());
        }
        let estimate = {
            let s = self.sessions.get(name).unwrap();
            s.source.len() + s.song.to_string().len() + s.ir.as_ref().map(Value::to_string).unwrap_or_default().len()
        };
        if self.snapshot_bytes.saturating_add(estimate) > MAX_SNAPSHOT_BYTES {
            return Err(format!("snapshot memory budget exceeded ({MAX_SNAPSHOT_BYTES} bytes)"));
        }
        let s = self.sessions.get_mut(name).unwrap();
        let id = format!("s{}", s.next_snap);
        s.next_snap += 1;
        let snap = Snapshot {
            id: id.clone(),
            label: label.to_string(),
            created_at: now_iso(),
            rev: s.rev,
            source: s.source.clone(),
            song: s.song.clone(),
            ir: s.ir.clone(),
            compile_ms: s.compile_ms,
        };
        let events = snap.song.get("events").and_then(Value::as_array).map(Vec::len).unwrap_or(0);
        let meta = json!({
            "id": snap.id,
            "label": snap.label,
            "createdAt": snap.created_at,
            "rev": snap.rev,
            "title": snap.song.get("title").cloned().unwrap_or(Value::Null),
            "events": events,
        });
        s.snapshots.push(snap);
        self.snapshot_bytes = self.snapshot_bytes.saturating_add(estimate);
        let snapshots = Self::snapshots_json(s);
        Ok(json!({ "saved": true, "snapshot": meta, "snapshots": snapshots }))
    }

    pub fn snapshot_list(&mut self, name: &str, demo_path: &Path) -> Result<Value, String> {
        self.ensure_impl(name, demo_path)?;
        let s = self.sessions.get(name).unwrap();
        Ok(json!({ "name": s.name, "snapshots": Self::snapshots_json(s) }))
    }

    pub fn snapshot_restore(&mut self, name: &str, id: &str, demo_path: &Path) -> Result<Value, String> {
        self.snapshot_restore_if_match(name, id, None, None, demo_path)
    }

    pub fn snapshot_restore_if_match(&mut self, name: &str, id: &str, rev: Option<u64>, source_hash: Option<&str>, demo_path: &Path) -> Result<Value, String> {
        self.ensure_impl(name, demo_path)?;
        if rev.is_some() || source_hash.is_some() {
            let current = Self::status_of(self.sessions.get(name).unwrap());
            if rev.is_some_and(|v| current["rev"].as_u64() != Some(v))
                || source_hash.is_some_and(|v| current["sourceHash"].as_str() != Some(v))
            {
                return Err("Session changed. Reload the latest revision before restoring.".into());
            }
        }
        let s = self.sessions.get_mut(name).unwrap();
        let snap = if let Some(found) = s.snapshots.iter().find(|x| x.id == id) {
            found
        } else {
            let mut matching = s.snapshots.iter().filter(|x| !x.label.is_empty() && x.label == id);
            let first = matching.next().ok_or_else(|| format!("snapshot not found: {id}"))?;
            if matching.next().is_some() {
                return Err(format!("ambiguous snapshot label: {id}; restore by snapshot id"));
            }
            first
        }.clone();
        self.check_project_budget(name,&snap.source,&snap.song,snap.ir.as_ref())?;
        let s = self.sessions.get_mut(name).unwrap();
        s.source = snap.source;
        s.song = snap.song;
        s.ir = snap.ir;
        s.compile_ms = snap.compile_ms;
        s.rev += 1;
        s.updated_at = now_iso();
        s.pcm_cache = None;
        s.pcm_stats = None;
        s.pcm_stem = None;
        let mut out = Self::status_of(s);
        if let Some(obj) = out.as_object_mut() {
            obj.insert("restored".into(), json!(snap.id));
            obj.insert("restoredRev".into(), json!(snap.rev));
        }
        Ok(out)
    }

    pub fn list(&self) -> Value {
        let sessions: Vec<Value> = self
            .sessions
            .values()
            .map(|s| {
                json!({
                    "name": s.name,
                    "title": s.song.get("title").cloned().unwrap_or(Value::Null),
                    "events": s.song.get("events").and_then(Value::as_array).map(Vec::len).unwrap_or(0),
                    "rev": s.rev,
                })
            })
            .collect();
        json!({ "sessions": sessions })
    }
}

impl Default for Store {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn demo_path() -> std::path::PathBuf {
        std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../runtime/examples/demo-song.js")
    }

    #[test]
    fn sha256_matches_standard_vectors() {
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(sha256_hex(b""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    }

    #[test]
    fn error_contract_has_user_location_and_sha_hash() {
        let demo = demo_path();
        let mut store = Store::new();
        let st = store.status("default", &demo).unwrap();
        let src = fs::read_to_string(&demo).unwrap();
        let expect = format!("{}", sha256_hex(src.as_bytes()));
        assert_eq!(st["sourceHash"], expect[..12]);
        let bad = "const title = 'x'\nconst tempo = 120\nconst durationSec = 1\nconst tracks = []\nthis is not valid\n";
        let err = store.script("default", bad, &demo).unwrap_err();
        let ej: Value = serde_json::from_str(&err).unwrap();
        assert_eq!(ej["kind"], "ParseError");
        assert_eq!(ej["location"]["line"], 5);
        assert!(ej["location"]["column"].is_number());
        assert!(!ej["message"].as_str().unwrap().contains("<program>:78"));
        let rt = "const title = 'x'\nconst tempo = 120\nconst durationSec = 1\nconst tracks = []\nthrow new Error('boom-check')\n";
        let err = store.script("default", rt, &demo).unwrap_err();
        let ej: Value = serde_json::from_str(&err).unwrap();
        assert_eq!(ej["kind"], "ExecutionFailure");
        assert_eq!(ej["location"]["line"], 5);
        assert!(ej["message"].as_str().unwrap().contains("boom-check"));
    }

    #[test]
    fn script_apply_rollback_snapshot_render() {
        let demo = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/issue-33/one-note.js");
        let mut store = Store::new();
        let st = store.status("default", &demo).unwrap();
        assert_eq!(st["events"], 1);
        let snap = store.snapshot_save("default", "base", &demo).unwrap();
        assert_eq!(snap["snapshot"]["id"], "s1");
        let src = fs::read_to_string(&demo).unwrap().replace("const tempo = 120", "const tempo = 100");
        let applied = store.script_if_match("default", &src, Some(1), st["sourceHash"].as_str(), &demo).unwrap();
        assert_eq!(applied["tempo"], 100);
        assert_eq!(applied["rev"], 2);
        assert!(store.script_if_match("default", &src, Some(1), None, &demo).is_err());
        let err = store.script("default", "const title = 'x'\nthrow new Error('boom-check')", &demo).unwrap_err();
        let err_json: Value = serde_json::from_str(&err).unwrap();
        assert_eq!(err_json["kind"], "ExecutionFailure");
        assert!(err_json["message"].as_str().unwrap().contains("boom-check"));
        assert_eq!(err_json["stateUnchanged"], true);
        assert_eq!(err_json["rolledBack"], true);
        let after = store.status("default", &demo).unwrap();
        assert_eq!(after["tempo"], 100);
        assert_eq!(after["rev"], 2);
        let restored = store.snapshot_restore("default", "base", &demo).unwrap();
        assert_eq!(restored["rev"], 3);
        assert_eq!(restored["sourceHash"], st["sourceHash"]);
        assert_eq!(restored["tempo"], 120);
        let out = std::env::temp_dir().join(format!("hem-store-test-{}.wav", std::process::id()));
        let rep = store.render("default", out.to_str().unwrap(), &demo).unwrap();
        assert_eq!(rep["frames"], 48000);
        assert_eq!(rep["cached"], false);
        let rep2 = store.render("default", out.to_str().unwrap(), &demo).unwrap();
        assert_eq!(rep2["cached"], true);
        fs::remove_file(&out).ok();
    }

    #[test]
    fn snapshot_ids_win_over_labels_and_ambiguous_labels_are_rejected() {
        let demo = demo_path();
        let mut store = Store::new();
        store.status("snap-test", &demo).unwrap();
        assert!(store.snapshot_save("snap-test", "s2", &demo).is_err());
        let first = store.snapshot_save("snap-test", "first", &demo).unwrap();
        assert_eq!(first["snapshot"]["id"], "s1");
        let second = store.snapshot_save("snap-test", "duplicate", &demo).unwrap();
        assert_eq!(second["snapshot"]["id"], "s2");
        let restored = store.snapshot_restore("snap-test", "s2", &demo).unwrap();
        assert_eq!(restored["restored"], "s2");
        assert!(store.snapshot_save("snap-test", "duplicate", &demo).is_err());
    }

    #[test]
    fn conditional_script_and_restore_reject_stale_revision_without_mutating() {
        let demo = demo_path();
        let mut store = Store::new();
        let initial = store.status("conditional", &demo).unwrap();
        let hash = initial["sourceHash"].as_str().unwrap();
        let snap = store.snapshot_save("conditional", "base", &demo).unwrap();
        let changed_source = fs::read_to_string(&demo).unwrap().replace("const tempo = 120", "const tempo = 99");
        store.script_if_match("conditional", &changed_source, Some(1), Some(hash), &demo).unwrap();
        let stale_script = store.script_if_match("conditional", &changed_source, Some(1), Some(hash), &demo);
        assert!(stale_script.unwrap_err().contains("Session changed"));
        let before = store.status("conditional", &demo).unwrap();
        let stale_restore = store.snapshot_restore_if_match("conditional", snap["snapshot"]["id"].as_str().unwrap(), Some(1), Some(hash), &demo);
        assert!(stale_restore.unwrap_err().contains("Session changed"));
        assert_eq!(store.status("conditional", &demo).unwrap()["rev"], before["rev"]);
    }

    #[test]
    fn reset_flag_and_failed_script_does_not_create_session() {
        let demo = demo_path();
        let mut store = Store::new();
        // Failing script on an unknown session must not create it (staged/rollback semantics).
        let err = store
            .script("ghost", "const title = 'x'\nthis is not valid", &demo)
            .unwrap_err();
        let err_json: Value = serde_json::from_str(&err).unwrap();
        assert_eq!(err_json["kind"], "ParseError");
        assert_eq!(err_json["rolledBack"], true);
        assert_eq!(err_json["location"]["line"], 2);
        assert!(!store.sessions.contains_key("ghost"));

        // Runtime failure on an unknown session also must not create it.
        let rt_err = store.script("new2", "const title = 'x'\nthrow new Error('boom')", &demo);
        assert!(rt_err.is_err());
        assert!(!store.sessions.contains_key("new2"));

        // Successful script on an unknown session creates it (Node parity: rev 2).
        let src = fs::read_to_string(&demo).unwrap();
        let ok = store.script("new", &src, &demo).unwrap();
        assert_eq!(ok["applied"], true);
        assert_eq!(ok["rev"], 2);
        assert!(store.sessions.contains_key("new"));

        let st = store.status("default", &demo).unwrap();
        store.snapshot_save("default", "base", &demo).unwrap();
        let reset = store.reset("default", &demo).unwrap();
        assert_eq!(reset["reset"], true);
        assert_eq!(reset["rev"], 2);
        assert_eq!(reset["snapshots"].as_array().unwrap().len(), 1);
        assert_eq!(st["rev"], 1);
    }

    #[test]
    fn render_diagnostics_cold_warm_and_opt_out() {
        let demo = demo_path();
        let mut store = Store::new();
        let out = std::env::temp_dir().join(format!("hem-diag-test-{}.wav", std::process::id()));
        let out_str = out.to_str().unwrap();
        crate::render_plan::sampler::reuse::clear();
        crate::render_plan::sampler::reuse::begin();

        let cold = store.render("diag", out_str, &demo).unwrap();
        let d_cold = cold["renderDiagnostics"].as_object().expect("missing renderDiagnostics");
        assert_eq!(d_cold["format"], "v1");
        assert_eq!(d_cold["packedBytes"], 0);
        let prep = d_cold["prepareMs"].as_f64().unwrap();
        let ren = d_cold["renderMs"].as_f64().unwrap();
        let dsp = d_cold["dspMs"].as_f64().unwrap();
        let wr = d_cold["writeMs"].as_f64().unwrap();
        let tot = d_cold["totalMs"].as_f64().unwrap();
        for v in [prep, ren, dsp, wr, tot] {
            assert!(v.is_finite() && v >= 0.0, "non-finite or negative metric: {v}");
        }
        assert!(ren + 0.002 >= dsp, "renderMs {ren} should cover dspMs {dsp}");
        assert!(tot + 0.01 >= prep + ren + wr, "totalMs {tot} should cover phase sum");
        let c_cold = d_cold["cache"].as_object().unwrap();
        assert_eq!(c_cold["pcm"], "miss");
        assert_eq!(c_cold["pcmStored"], true);
        assert_eq!(c_cold["pcmBytes"], 384000 * 4);
        assert_eq!(c_cold["pcmStoreBytes"], 384000 * 4);
        assert_eq!(c_cold["pcmEvicted"], 0);
        assert_eq!(c_cold["premaster"], "skipped");
        assert!(c_cold.contains_key("planesReused"));
        assert!(c_cold.contains_key("planesBuilt"));
        assert!(!c_cold.contains_key("spectral"));
        let serialized = cold["renderDiagnostics"].to_string();
        assert!(!serialized.contains(out_str));
        assert!(!serialized.contains(demo.to_str().unwrap()));
        assert!(!serialized.contains("const title"));

        crate::render_plan::sampler::reuse::begin();
        let warm = store.render("diag", out_str, &demo).unwrap();
        assert_eq!(warm["cached"], true);
        let d_warm = warm["renderDiagnostics"].as_object().unwrap();
        assert_eq!(d_warm["renderMs"], 0.0);
        assert_eq!(d_warm["dspMs"], 0.0);
        assert_eq!(d_warm["cache"]["pcm"], "hit");
        assert_eq!(d_warm["cache"]["premaster"], "skipped");

        let legacy = store.render_stem_with_diagnostics("diag", out_str, None, &demo, false).unwrap();
        assert!(legacy.get("renderDiagnostics").is_none());
        assert_eq!(legacy["cached"], true);
        assert_eq!(legacy["frames"], 384000);
        assert!(legacy["wavBytes"].as_u64().unwrap() > 0);
        assert!(legacy["renderMs"].is_number());
        crate::render_plan::sampler::reuse::clear();
        fs::remove_file(&out).ok();
    }
}

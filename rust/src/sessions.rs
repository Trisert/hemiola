//! Session store: compiled songs, snapshots (source+song), rollback-on-failure, PCM cache.
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::engine::{render_song, round2, round4, write_wav, ENGINE_SR};
use crate::song::compile_song;

#[derive(Clone)]
pub struct Snapshot {
    pub id: String,
    pub label: String,
    pub created_at: String,
    pub rev: u64,
    pub source: String,
    pub song: Value,
    pub compile_ms: f64,
}

pub struct Session {
    pub name: String,
    pub source: String,
    pub song: Value,
    pub compile_ms: f64,
    pub rev: u64,
    pub updated_at: String,
    pub snapshots: Vec<Snapshot>,
    pub next_snap: u64,
    pub pcm_cache: Option<Vec<f32>>,
    pub pcm_stats: Option<Value>,
}

pub struct Store {
    pub sessions: BTreeMap<String, Session>,
}

fn now_iso() -> String {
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

fn hash_source(source: &str) -> String {
    let mut h: u64 = 0xcbf29ce484222325;
    for b in source.as_bytes() {
        h ^= *b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")[..12].to_string()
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

fn parse_compile_error(err: &str) -> Value {
    let kind = "ExecutionFailure".to_string();
    let mut location = Value::Null;
    if let Some(idx) = err.rfind("at <program>:") {
        let rest = &err[idx + "at <program>:".len()..];
        let nums: Vec<u32> = rest
            .split(|c: char| !c.is_ascii_digit())
            .filter(|s| !s.is_empty())
            .take(2)
            .filter_map(|s| s.parse().ok())
            .collect();
        if nums.len() == 2 {
            location = json!([nums[0], nums[1]]);
        }
    }
    json!({
        "kind": kind,
        "message": err,
        "location": location,
        "rolledBack": true,
        "stateUnchanged": true,
    })
}

impl Store {
    pub fn new() -> Self {
        Store { sessions: BTreeMap::new() }
    }

    fn ensure_impl(&mut self, name: &str, demo_path: &Path) -> Result<(), String> {
        if self.sessions.contains_key(name) {
            return Ok(());
        }
        let source = fs::read_to_string(demo_path)
            .map_err(|e| format!("read {}: {e}", demo_path.display()))?;
        let t0 = std::time::Instant::now();
        let song = compile_song(&source)?;
        let compile_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let now = now_iso();
        let session = Session {
            name: name.to_string(),
            source,
            song,
            compile_ms,
            rev: 1,
            updated_at: now,
            snapshots: Vec::new(),
            next_snap: 1,
            pcm_cache: None,
            pcm_stats: None,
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
        json!({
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
        })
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
        let source = fs::read_to_string(demo_path)
            .map_err(|e| format!("read {}: {e}", demo_path.display()))?;
        let t0 = std::time::Instant::now();
        let song = compile_song(&source)?;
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
            compile_ms,
            rev: 1,
            updated_at: now,
            snapshots,
            next_snap,
            pcm_cache: None,
            pcm_stats: None,
        };
        self.sessions.insert(name.to_string(), session);
        let mut out = Self::status_of(self.sessions.get(name).unwrap());
        if let Some(obj) = out.as_object_mut() {
            obj.insert("reset".into(), json!(true));
        }
        Ok(out)
    }

    pub fn script(&mut self, name: &str, source: &str, demo_path: &Path) -> Result<Value, String> {
        let _ = demo_path;
        if source.trim().is_empty() {
            return Err(json!({"kind":"ExecutionFailure","message":"source is required","location":null,"rolledBack":true,"stateUnchanged":true}).to_string());
        }
        // Staged execution: compile BEFORE mutating/creating session state (rollback-on-failure).
        let t0 = std::time::Instant::now();
        let song = match compile_song(source) {
            Ok(s) => s,
            Err(e) => return Err(parse_compile_error(&e).to_string()),
        };
        let compile_ms = t0.elapsed().as_secs_f64() * 1000.0;
        let now = now_iso();
        if let Some(s) = self.sessions.get_mut(name) {
            s.source = source.to_string();
            s.song = song;
            s.compile_ms = compile_ms;
            s.rev += 1;
            s.updated_at = now;
            s.pcm_cache = None;
            s.pcm_stats = None;
        } else {
            // Node creates a fresh session (rev 1) then bumps rev => rev 2.
            let session = Session {
                name: name.to_string(),
                source: source.to_string(),
                song,
                compile_ms,
                rev: 2,
                updated_at: now,
                snapshots: Vec::new(),
                next_snap: 1,
                pcm_cache: None,
                pcm_stats: None,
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
        if out.trim().is_empty() {
            return Err("out path is required".into());
        }
        self.ensure_impl(name, demo_path)?;
        let t0 = std::time::Instant::now();
        // Ensure cache exists.
        let cache_hit = self.sessions.get(name).unwrap().pcm_cache.is_some();
        let rendered_ms;
        if !cache_hit {
            let song = self.sessions.get(name).unwrap().song.clone();
            let rendered = render_song(&song)?;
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
            s.pcm_cache = Some(rendered.pcm);
            s.pcm_stats = Some(stats);
        } else {
            rendered_ms = 0.0;
        }
        let (pcm, stats) = {
            let s = self.sessions.get(name).unwrap();
            (s.pcm_cache.as_ref().unwrap(), s.pcm_stats.as_ref().unwrap().clone())
        };
        let out_path = std::path::PathBuf::from(out);
        write_wav(&out_path, pcm, ENGINE_SR)?;
        let abs = fs::canonicalize(&out_path).unwrap_or_else(|_| out_path.clone());
        let wav_bytes = fs::metadata(&out_path).map(|m| m.len()).unwrap_or(0);
        let s = self.sessions.get(name).unwrap();
        let mut result = json!({
            "name": s.name,
            "rev": s.rev,
            "title": s.song.get("title").cloned().unwrap_or(Value::Null),
            "tempo": s.song.get("tempo").cloned().unwrap_or(Value::Null),
            "durationSec": s.song.get("durationSec").cloned().unwrap_or(Value::Null),
            "events": s.song.get("events").and_then(Value::as_array).map(Vec::len).unwrap_or(0),
            "sampleRate": ENGINE_SR,
            "renderMs": round2(if cache_hit { t0.elapsed().as_secs_f64() * 1000.0 } else { rendered_ms }),
            "wav": abs.display().to_string(),
            "wavBytes": wav_bytes,
            "cached": cache_hit,
        });
        if let (Some(obj), Some(st)) = (result.as_object_mut(), stats.as_object()) {
            for (k, v) in st {
                obj.insert(k.clone(), v.clone());
            }
        }
        Ok(result)
    }

    pub fn snapshot_save(&mut self, name: &str, label: &str, demo_path: &Path) -> Result<Value, String> {
        self.ensure_impl(name, demo_path)?;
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
        let snapshots = Self::snapshots_json(s);
        Ok(json!({ "saved": true, "snapshot": meta, "snapshots": snapshots }))
    }

    pub fn snapshot_list(&mut self, name: &str, demo_path: &Path) -> Result<Value, String> {
        self.ensure_impl(name, demo_path)?;
        let s = self.sessions.get(name).unwrap();
        Ok(json!({ "name": s.name, "snapshots": Self::snapshots_json(s) }))
    }

    pub fn snapshot_restore(&mut self, name: &str, id: &str, demo_path: &Path) -> Result<Value, String> {
        self.ensure_impl(name, demo_path)?;
        let s = self.sessions.get_mut(name).unwrap();
        let snap = s
            .snapshots
            .iter()
            .find(|x| x.id == id || (!x.label.is_empty() && x.label == id))
            .cloned()
            .ok_or_else(|| format!("snapshot not found: {id}"))?;
        s.source = snap.source;
        s.song = snap.song;
        s.compile_ms = snap.compile_ms;
        s.rev += 1;
        s.updated_at = now_iso();
        s.pcm_cache = None;
        s.pcm_stats = None;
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
    fn script_apply_rollback_snapshot_render() {
        let demo = demo_path();
        let mut store = Store::new();
        let st = store.status("default", &demo).unwrap();
        assert_eq!(st["events"], 124);
        let snap = store.snapshot_save("default", "base", &demo).unwrap();
        assert_eq!(snap["snapshot"]["id"], "s1");
        let src = fs::read_to_string(&demo).unwrap().replace("const tempo = 120", "const tempo = 100");
        let applied = store.script("default", &src, &demo).unwrap();
        assert_eq!(applied["tempo"], 100);
        assert_eq!(applied["rev"], 2);
        let err = store.script("default", "const title = 'x'\nthrow new Error('boom-check')", &demo).unwrap_err();
        let err_json: Value = serde_json::from_str(&err).unwrap();
        assert_eq!(err_json["rolledBack"], true);
        let after = store.status("default", &demo).unwrap();
        assert_eq!(after["tempo"], 100);
        assert_eq!(after["rev"], 2);
        let restored = store.snapshot_restore("default", "base", &demo).unwrap();
        assert_eq!(restored["tempo"], 120);
        let out = std::env::temp_dir().join(format!("hem-store-test-{}.wav", std::process::id()));
        let rep = store.render("default", out.to_str().unwrap(), &demo).unwrap();
        assert_eq!(rep["frames"], 384000);
        assert_eq!(rep["cached"], false);
        let rep2 = store.render("default", out.to_str().unwrap(), &demo).unwrap();
        assert_eq!(rep2["cached"], true);
        fs::remove_file(&out).ok();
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
        assert_eq!(err_json["kind"], "ExecutionFailure");
        assert_eq!(err_json["rolledBack"], true);
        assert!(err_json["location"].is_array() || err_json["location"].is_null());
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
        assert_eq!(reset["rev"], 1);
        assert_eq!(reset["snapshots"].as_array().unwrap().len(), 1);
        assert_eq!(st["rev"], 1);
    }
}

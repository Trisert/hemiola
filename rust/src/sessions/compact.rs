use super::*;

fn integer(p: &Value, k: &str, default: u64, min: u64, max: u64) -> Result<usize, String> {
    match p.get(k) {
        None => Ok(default as usize),
        Some(x) => x
            .as_u64()
            .filter(|n| (min..=max).contains(n))
            .map(|n| n as usize)
            .ok_or_else(|| format!("{k} must be {min}..{max}")),
    }
}
impl Store {
    pub fn patch(&mut self, name: &str, p: &Value, demo: &Path) -> Result<Value, String> {
        let rev = p["rev"].as_u64().ok_or("rev required")?;
        let hash = p
            .get("sourceHash")
            .map(|x| x.as_str().ok_or("invalid sourceHash"))
            .transpose()?;
        let s = self.sessions.get(name).ok_or("unknown session")?;
        if rev != s.rev || hash.is_some_and(|x| x != hash_source(&s.source)) {
            return Err("Session changed. Inspect again before editing.".into());
        }
        let next = edit::patch(&s.source, &p["edits"], MAX_SOURCE_BYTES)?;
        let r = self.apply_script(name, &next, Some(rev), hash, demo, true)?;
        Ok(
            json!({"name":name,"applied":true,"rev":r["rev"],"sourceHash":r["sourceHash"],"events":r["events"],"compileMs":r["compileMs"]}),
        )
    }
    pub fn inspect(&self, name: &str, p: &Value) -> Result<Value, String> {
        let s = self.sessions.get(name).ok_or("unknown session")?;
        let mut r = json!({"name":name,"rev":s.rev,"sourceHash":hash_source(&s.source)});
        let offset = integer(p, "offset", 0, 0, MAX_SOURCE_BYTES as u64)?;
        let limit = integer(p, "limit", 12, 1, 64)?;
        let channel = p
            .get("channel")
            .map(|x| x.as_str().ok_or("invalid channel"))
            .transpose()?;
        let view = p
            .get("view")
            .map(|v| v.as_str().ok_or("invalid view"))
            .transpose()?
            .unwrap_or("summary");
        let events = s.song["events"].as_array().ok_or("missing events")?;
        let mut rows = Vec::new();
        let mut total = 0;
        let mut add = |make: &mut dyn FnMut() -> Value| {
            if total >= offset && rows.len() < limit {
                rows.push(make());
            }
            total += 1;
        };
        match view {
            "summary" => {
                r["events"] = json!(events.len());
                r["tracks"] = Value::Object(track_counts(&s.song));
                r["tempo"] = s.song["tempo"].clone();
                r["durationSec"] = s.song["durationSec"].clone();
                return Ok(r);
            }
            "channels" => {
                let ir = s.ir.as_ref().ok_or("channels view requires v2")?;
                for c in ir["channels"].as_array().ok_or("missing channels")? {
                    if channel.is_some_and(|id| c["id"] != id) {
                        continue;
                    }
                    add(&mut || {
                        let mut ch = c.clone();
                        if let Some(z) = ch.pointer_mut("/params/sampler/zones") {
                            *z = json!({"count":z.as_array().map_or(0,Vec::len)});
                        }
                        ch
                    });
                }
            }
            "events" => {
                let start = integer(p, "bar", 0, 0, 1_000_000)?;
                let bars = integer(
                    p,
                    "bars",
                    if p.get("bar").is_some() { 1 } else { 1_000_000 },
                    1,
                    1_000_000,
                )?;
                let sec = 240.
                    / s.song["tempo"]
                        .as_f64()
                        .filter(|v| *v > 0.)
                        .ok_or("invalid tempo")?;
                for ev in events {
                    let t = ev["start"].as_f64().unwrap_or(0.);
                    if channel.is_some_and(|id| ev["track"] != id)
                        || t < start as f64 * sec
                        || t >= (start + bars) as f64 * sec
                    {
                        continue;
                    }
                    add(&mut || ev.clone());
                }
            }
            "source" => {
                let find = p
                    .get("find")
                    .map(|v| v.as_str().ok_or("invalid find"))
                    .transpose()?
                    .unwrap_or("");
                let first = if find.is_empty() {
                    0
                } else {
                    let pos = s.source.find(find).ok_or("text not found")?;
                    s.source[..pos].bytes().filter(|b| *b == b'\n').count()
                };
                for (i, line) in s.source.lines().enumerate().skip(first) {
                    add(&mut || json!({"line":i+1,"text":line}));
                }
            }
            _ => return Err("unknown inspect view".into()),
        }
        r["total"] = json!(total);
        if offset + rows.len() < total {
            r["next"] = json!(offset + rows.len());
        }
        r["items"] = Value::Array(rows);
        if r.to_string().len() > 32768 {
            return Err("inspection exceeds 32 KiB; narrow selection or use song_source".into());
        }
        Ok(r)
    }
}

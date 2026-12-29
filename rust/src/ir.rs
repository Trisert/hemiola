//! ProjectIR v1: validation and inspection (`hem plan` summary).
//!
//! The guest DSL emits a ProjectIR JSON document; this module validates it
//! headlessly and produces a compact, stable summary. Unknown fields are
//! ignored (forward-compatible). No rendering/event expansion lives here.

use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IrIssue {
    pub path: String,
    pub message: String,
}

impl IrIssue {
    fn new(path: impl Into<String>, message: impl Into<String>) -> Self {
        Self { path: path.into(), message: message.into() }
    }
}

impl fmt::Display for IrIssue {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        if self.path.is_empty() {
            write!(f, "{}", self.message)
        } else {
            write!(f, "{}: {}", self.path, self.message)
        }
    }
}

const SEND_TYPES: [&str; 3] = ["reverb", "delay", "chorus"];
const CURVES: [&str; 3] = ["linear", "exp", "step"];

fn is_finite_number(v: &Value) -> Option<f64> {
    v.as_f64().filter(|n| n.is_finite())
}

fn as_integer(v: &Value) -> Option<i64> {
    match v {
        Value::Number(n) => {
            // Preserve JSON's number category. Accepting 2.0 here while downstream
            // consumers use as_i64() silently changes repeat/transpose semantics.
            n.as_i64().or_else(|| n.as_u64().and_then(|u| i64::try_from(u).ok()))
        }
        _ => None,
    }
}

struct Ctx {
    issues: Vec<IrIssue>,
}

impl Ctx {
    fn new() -> Self {
        Self { issues: Vec::new() }
    }

    fn err(&mut self, path: impl Into<String>, message: impl Into<String>) {
        self.issues.push(IrIssue::new(path, message));
    }

    fn req_object<'a>(&mut self, v: &'a Value, path: &str) -> Option<&'a Map<String, Value>> {
        match v {
            Value::Object(m) => Some(m),
            _ => {
                self.err(path, "deve essere un oggetto");
                None
            }
        }
    }

    fn int_field(
        &mut self,
        obj: &Map<String, Value>,
        key: &str,
        path: &str,
        min: i64,
    ) -> Option<i64> {
        let Some(v) = obj.get(key) else {
            self.err(path, format!("campo obbligatorio mancante (intero >= {min})"));
            return None;
        };
        match as_integer(v) {
            Some(i) if i >= min => Some(i),
            Some(_) => {
                self.err(path, format!("deve essere un intero >= {min}"));
                None
            }
            None => {
                self.err(path, format!("deve essere un intero >= {min}"));
                None
            }
        }
    }

    fn req_number_min(
        &mut self,
        obj: &Map<String, Value>,
        key: &str,
        path: &str,
        min: f64,
        strict: bool,
    ) -> Option<f64> {
        let Some(v) = obj.get(key) else {
            self.err(path, "campo obbligatorio mancante");
            return None;
        };
        match is_finite_number(v) {
            Some(n) if (strict && n > min) || (!strict && n >= min) => Some(n),
            Some(_) => {
                let op = if strict { ">" } else { ">=" };
                self.err(path, format!("deve essere un numero finito {op} {min}"));
                None
            }
            None => {
                self.err(path, "deve essere un numero finito");
                None
            }
        }
    }

    fn opt_number_range(
        &mut self,
        obj: &Map<String, Value>,
        key: &str,
        path: &str,
        min: f64,
        max: f64,
        default: f64,
    ) -> f64 {
        let Some(v) = obj.get(key) else { return default };
        match is_finite_number(v) {
            Some(n) if n >= min && n <= max => n,
            Some(_) => {
                self.err(path, format!("deve essere un numero compreso tra {min} e {max}"));
                default
            }
            None => {
                self.err(path, "deve essere un numero finito");
                default
            }
        }
    }

    fn opt_number(&mut self, obj: &Map<String, Value>, key: &str, path: &str, default: f64) -> f64 {
        let Some(v) = obj.get(key) else { return default };
        match is_finite_number(v) {
            Some(n) => n,
            None => {
                self.err(path, "deve essere un numero finito");
                default
            }
        }
    }

    fn opt_int(
        &mut self,
        obj: &Map<String, Value>,
        key: &str,
        path: &str,
        min: i64,
        default: i64,
    ) -> i64 {
        let Some(v) = obj.get(key) else { return default };
        match as_integer(v) {
            Some(i) if i >= min => i,
            Some(_) => {
                self.err(path, format!("deve essere un intero >= {min}"));
                default
            }
            None => {
                self.err(path, format!("deve essere un intero >= {min}"));
                default
            }
        }
    }

    fn opt_opt_object<'a>(
        &mut self,
        obj: &'a Map<String, Value>,
        key: &str,
        path: &str,
    ) -> Option<&'a Map<String, Value>> {
        match obj.get(key) {
            None => None,
            Some(v @ Value::Object(_)) => v.as_object(),
            Some(_) => {
                self.err(path, "deve essere un oggetto");
                None
            }
        }
    }
}

fn validate_id(
    ctx: &mut Ctx,
    obj: &Map<String, Value>,
    path: &str,
    seen: &mut BTreeMap<String, usize>,
    kind: &str,
) -> Option<String> {
    let id_path = format!("{path}.id");
    let Some(v) = obj.get("id") else {
        ctx.err(id_path, "campo obbligatorio mancante (stringa non vuota)");
        return None;
    };
    let Some(id) = v.as_str() else {
        ctx.err(id_path, "deve essere una stringa non vuota");
        return None;
    };
    if id.trim().is_empty() {
        ctx.err(id_path, "deve essere una stringa non vuota");
        return None;
    }
    if let Some(first) = seen.get(id) {
        ctx.err(id_path, format!("id {kind} duplicato \"{id}\" (già usato in {path}[{first}])"));
        return None;
    }
    seen.insert(id.to_string(), seen.len());
    Some(id.to_string())
}

/// Validates a ProjectIR v1 document. Returns all issues found, with precise paths.
pub fn validate(v: &Value) -> Result<(), Vec<IrIssue>> {
    let issues = validate_collect(v);
    if issues.is_empty() { Ok(()) } else { Err(issues) }
}

fn validate_collect(v: &Value) -> Vec<IrIssue> {
    let mut ctx = Ctx::new();
    let Some(root) = ctx.req_object(v, "") else {
        return ctx.issues;
    };

    // irVersion == 1
    match root.get("irVersion") {
        Some(x) if as_integer(x) == Some(1) => {}
        Some(_) => ctx.err("irVersion", "deve essere 1"),
        None => ctx.err("irVersion", "campo obbligatorio mancante (deve essere 1)"),
    }

    // meta
    match root.get("meta") {
        None => ctx.err("meta", "campo obbligatorio mancante"),
        Some(mv) => {
            if let Some(meta) = ctx.req_object(mv, "meta") {
                match meta.get("title") {
                    Some(Value::String(s)) if !s.trim().is_empty() => {}
                    Some(Value::String(_)) => ctx.err("meta.title", "deve essere una stringa non vuota"),
                    Some(_) => ctx.err("meta.title", "deve essere una stringa non vuota"),
                    None => ctx.err("meta.title", "campo obbligatorio mancante"),
                }
                ctx.req_number_min(meta, "tempo", "meta.tempo", 0.0, true);
                ctx.int_field(meta, "bars", "meta.bars", 1);
                if let Some(ts) = meta.get("timeSig") {
                    match ts.as_array() {
                        Some(a) if a.len() == 2 => {
                            let num = as_integer(&a[0]);
                            let den = as_integer(&a[1]);
                            match (num, den) {
                                (Some(n), Some(d)) if n > 0 && d > 0 => {}
                                _ => ctx.err("meta.timeSig", "deve contenere due interi > 0"),
                            }
                        }
                        Some(_) => ctx.err("meta.timeSig", "deve essere un array di due interi > 0"),
                        None => ctx.err("meta.timeSig", "deve essere un array di due interi > 0"),
                    }
                }
                if let Some(dv) = meta.get("durationSec") {
                    match is_finite_number(dv) {
                        Some(n) if n > 0.0 => {}
                        _ => ctx.err("meta.durationSec", "deve essere un numero finito > 0"),
                    }
                }
                ctx.opt_number_range(meta, "swing", "meta.swing", 0.0, 0.5, 0.0);
            }
        }
    }

    // mixer
    let mut send_ids: Vec<String> = Vec::new();
    let mut bus_ids: Vec<String> = Vec::new();
    if let Some(mixer) = ctx.opt_opt_object(root, "mixer", "mixer") {
        match mixer.get("master") {
            None => {}
            Some(mv) => {
                if let Some(master) = ctx.req_object(mv, "mixer.master") {
                    ctx.opt_number(master, "gainDb", "mixer.master.gainDb", 0.0);
                    ctx.opt_number(master, "ceilingDb", "mixer.master.ceilingDb", -0.2);
                }
            }
        }
        match mixer.get("sends") {
            None => {}
            Some(Value::Array(arr)) => {
                let mut seen: BTreeMap<String, usize> = BTreeMap::new();
                for (i, item) in arr.iter().enumerate() {
                    let path = format!("mixer.sends[{i}]");
                    let Some(obj) = ctx.req_object(item, &path) else { continue };
                    if let Some(id) = validate_id(&mut ctx, obj, &path, &mut seen, "send") {
                        send_ids.push(id);
                    }
                    match obj.get("type") {
                        Some(Value::String(s)) if SEND_TYPES.contains(&s.as_str()) => {}
                        Some(_) => ctx.err(format!("{path}.type"), "deve essere \"reverb\", \"delay\" o \"chorus\""),
                        None => ctx.err(format!("{path}.type"), "campo obbligatorio mancante"),
                    }
                    ctx.opt_opt_object(obj, "params", &format!("{path}.params"));
                }
            }
            Some(_) => ctx.err("mixer.sends", "deve essere un array"),
        }
        match mixer.get("buses") {
            None => {}
            Some(Value::Array(arr)) => {
                let mut seen: BTreeMap<String, usize> = BTreeMap::new();
                for (i, item) in arr.iter().enumerate() {
                    let path = format!("mixer.buses[{i}]");
                    let Some(obj) = ctx.req_object(item, &path) else { continue };
                    if let Some(id) = validate_id(&mut ctx, obj, &path, &mut seen, "bus") {
                        bus_ids.push(id);
                    }
                    ctx.opt_number(obj, "gainDb", &format!("{path}.gainDb"), 0.0);
                    ctx.opt_number_range(obj, "pan", &format!("{path}.pan"), -1.0, 1.0, 0.0);
                    match obj.get("insert") {
                        None => {}
                        Some(Value::Object(_)) => {}
                        Some(_) => ctx.err(format!("{path}.insert"), "deve essere un oggetto"),
                    }
                }
            }
            Some(_) => ctx.err("mixer.buses", "deve essere un array"),
        }
    }

    // channels
    let mut channel_ids: Vec<String> = Vec::new();
    if let Some(cv) = root.get("channels") {
        match cv {
            Value::Array(arr) => {
                let mut seen: BTreeMap<String, usize> = BTreeMap::new();
                for (i, item) in arr.iter().enumerate() {
                    let path = format!("channels[{i}]");
                    let Some(obj) = ctx.req_object(item, &path) else { continue };
                    if let Some(id) = validate_id(&mut ctx, obj, &path, &mut seen, "channel") {
                        channel_ids.push(id);
                    }
                    for key in ["preset", "synth"] {
                        if let Some(v) = obj.get(key) {
                            if !v.is_string() {
                                ctx.err(format!("{path}.{key}"), "deve essere una stringa");
                            }
                        }
                    }
                    ctx.opt_opt_object(obj, "params", &format!("{path}.params"));
                    ctx.opt_opt_object(obj, "groove", &format!("{path}.groove"));
                    match obj.get("bus") {
                        None => {}
                        Some(Value::String(b)) => {
                            if !bus_ids.iter().any(|x| x == b) {
                                ctx.err(format!("{path}.bus"), format!("bus \"{b}\" inesistente in mixer.buses"));
                            }
                        }
                        Some(_) => ctx.err(format!("{path}.bus"), "deve essere una stringa"),
                    }
                    ctx.opt_number(obj, "gainDb", &format!("{path}.gainDb"), 0.0);
                    ctx.opt_number_range(obj, "pan", &format!("{path}.pan"), -1.0, 1.0, 0.0);
                    if let Some(sv) = obj.get("sends") {
                        match sv {
                            Value::Object(map) => {
                                for (sid, level) in map {
                                    let sp = format!("{path}.sends.{sid}");
                                    if !send_ids.iter().any(|x| x == sid) {
                                        ctx.err(&sp, format!("send \"{sid}\" inesistente in mixer.sends"));
                                    }
                                    match is_finite_number(level) {
                                        Some(n) if (0.0..=1.0).contains(&n) => {}
                                        Some(_) => ctx.err(sp, "deve essere un numero compreso tra 0 e 1"),
                                        None => ctx.err(sp, "deve essere un numero finito"),
                                    }
                                }
                            }
                            _ => ctx.err(format!("{path}.sends"), "deve essere un oggetto (id send -> livello 0..1)"),
                        }
                    }
                }
            }
            _ => ctx.err("channels", "deve essere un array"),
        }
    }

    // patterns
    let mut pattern_names: Vec<String> = Vec::new();
    if let Some(pv) = root.get("patterns") {
        match pv {
            Value::Object(map) => {
                for (name, pat) in map {
                    pattern_names.push(name.clone());
                    let path = format!("patterns.{name}");
                    let Some(pobj) = ctx.req_object(pat, &path) else { continue };
                    ctx.int_field(pobj, "bars", &format!("{path}.bars"), 1);
                    match pobj.get("notes") {
                        Some(Value::Array(notes)) => {
                            for (i, nv) in notes.iter().enumerate() {
                                let np = format!("{path}.notes[{i}]");
                                let Some(n) = ctx.req_object(nv, &np) else { continue };
                                match n.get("ch") {
                                    Some(Value::String(s)) if !s.is_empty() => {
                                        if !channel_ids.iter().any(|x| x == s) {
                                            ctx.err(format!("{np}.ch"), format!("canale \"{s}\" inesistente in channels"));
                                        }
                                    }
                                    Some(_) => ctx.err(format!("{np}.ch"), "deve essere un id canale non vuoto"),
                                    None => ctx.err(format!("{np}.ch"), "campo obbligatorio mancante"),
                                }
                                ctx.req_number_min(n, "beat", &format!("{np}.beat"), 0.0, false);
                                ctx.req_number_min(n, "dur", &format!("{np}.dur"), 0.0, true);
                                let midi_is_number = match n.get("midi") {
                                    None | Some(Value::Null) => false,
                                    Some(v) => match is_finite_number(v) {
                                        Some(_) => true,
                                        None => {
                                            ctx.err(format!("{np}.midi"), "deve essere un numero finito oppure null");
                                            false
                                        }
                                    },
                                };
                                let freq_ok = match n.get("freq") {
                                    None => false,
                                    Some(v) => match is_finite_number(v) {
                                        Some(f) if f >= 0.0 => true,
                                        Some(_) => {
                                            ctx.err(format!("{np}.freq"), "deve essere un numero >= 0");
                                            false
                                        }
                                        None => {
                                            ctx.err(format!("{np}.freq"), "deve essere un numero finito >= 0");
                                            false
                                        }
                                    },
                                };
                                if !midi_is_number && !freq_ok {
                                    ctx.err(&np, "serve almeno un campo tra midi (numero) e freq (numero >= 0)");
                                }
                                ctx.req_number_min(n, "vel", &format!("{np}.vel"), 0.0, false)
                                    .and_then(|vel| {
                                        if vel <= 1.0 {
                                            Some(())
                                        } else {
                                            ctx.err(format!("{np}.vel"), "deve essere un numero compreso tra 0 e 1");
                                            None
                                        }
                                    });
                                if let Some(av) = n.get("accent") {
                                    if !av.is_boolean() {
                                        ctx.err(format!("{np}.accent"), "deve essere un boolean");
                                    }
                                }
                            }
                        }
                        Some(_) => ctx.err(format!("{path}.notes"), "deve essere un array"),
                        None => ctx.err(format!("{path}.notes"), "campo obbligatorio mancante (array)"),
                    }
                }
            }
            _ => ctx.err("patterns", "deve essere un oggetto"),
        }
    }

    // playlist
    if let Some(plv) = root.get("playlist") {
        match plv {
            Value::Array(arr) => {
                for (i, item) in arr.iter().enumerate() {
                    let path = format!("playlist[{i}]");
                    let Some(obj) = ctx.req_object(item, &path) else { continue };
                    match obj.get("pattern") {
                        Some(Value::String(s)) => {
                            if !pattern_names.iter().any(|x| x == s) {
                                ctx.err(format!("{path}.pattern"), format!("pattern \"{s}\" inesistente in patterns"));
                            }
                        }
                        Some(_) => ctx.err(format!("{path}.pattern"), "deve essere una stringa"),
                        None => ctx.err(format!("{path}.pattern"), "campo obbligatorio mancante"),
                    }
                    ctx.int_field(obj, "bar", &format!("{path}.bar"), 0);
                    ctx.opt_int(obj, "repeat", &format!("{path}.repeat"), 1, 1);
                    ctx.opt_int(obj, "transpose", &format!("{path}.transpose"), i64::MIN, 0);
                    ctx.opt_number(obj, "gainDb", &format!("{path}.gainDb"), 0.0);
                    if let Some(mv) = obj.get("mute") {
                        if !mv.is_boolean() {
                            ctx.err(format!("{path}.mute"), "deve essere un boolean");
                        }
                    }
                }
            }
            _ => ctx.err("playlist", "deve essere un array"),
        }
    }

    // automation
    if let Some(av) = root.get("automation") {
        match av {
            Value::Array(arr) => {
                for (i, item) in arr.iter().enumerate() {
                    let path = format!("automation[{i}]");
                    let Some(obj) = ctx.req_object(item, &path) else { continue };
                    match obj.get("target") {
                        Some(Value::String(s)) if !s.trim().is_empty() => {}
                        Some(_) => ctx.err(format!("{path}.target"), "deve essere una stringa non vuota"),
                        None => ctx.err(format!("{path}.target"), "campo obbligatorio mancante"),
                    }
                    match obj.get("points") {
                        Some(Value::Array(points)) => {
                            if points.is_empty() {
                                ctx.err(format!("{path}.points"), "deve contenere almeno un punto");
                            }
                            let mut prev_bar: Option<f64> = None;
                            for (j, pv) in points.iter().enumerate() {
                                let pp = format!("{path}.points[{j}]");
                                let Some(p) = ctx.req_object(pv, &pp) else { continue };
                                let bar = ctx.req_number_min(p, "bar", &format!("{pp}.bar"), 0.0, false);
                                if let Some(bar) = bar {
                                    if let Some(prev) = prev_bar {
                                        if bar < prev {
                                            ctx.err(
                                                format!("{pp}.bar"),
                                                format!("punti automation non ordinati: bar {bar} < bar precedente {prev}"),
                                            );
                                        }
                                    }
                                    prev_bar = Some(prev_bar.map_or(bar, |x| x.max(bar)));
                                }
                                let Some(val) = p.get("val") else {
                                    ctx.err(format!("{pp}.val"), "campo obbligatorio mancante (numero finito)");
                                    continue;
                                };
                                if is_finite_number(val).is_none() {
                                    ctx.err(format!("{pp}.val"), "deve essere un numero finito");
                                }
                                if let Some(cv) = p.get("curve") {
                                    match cv.as_str() {
                                        Some(c) if CURVES.contains(&c) => {}
                                        Some(_) => ctx.err(format!("{pp}.curve"), "deve essere \"linear\", \"exp\" o \"step\""),
                                        None => ctx.err(format!("{pp}.curve"), "deve essere una stringa"),
                                    }
                                }
                            }
                        }
                        _ => ctx.err(format!("{path}.points"), "deve essere un array con almeno un punto"),
                    }
                }
            }
            _ => ctx.err("automation", "deve essere un array"),
        }
    }

    ctx.issues
}

fn get_f64(obj: &Map<String, Value>, key: &str, default: f64) -> f64 {
    obj.get(key).and_then(is_finite_number).unwrap_or(default)
}

fn get_int(obj: &Map<String, Value>, key: &str, default: i64) -> i64 {
    obj.get(key).and_then(as_integer).unwrap_or(default)
}

/// Non-fatal diagnostics for a validated ProjectIR v1 document.
/// Flags issues that are valid schema-wise but commonly indicate authoring bugs:
/// - patterns defined in `patterns` but never referenced in `playlist`
/// - notes starting at or after `pattern.bars * 4` (often absolute beats by mistake)
pub fn warnings(ir: &Value) -> Vec<IrIssue> {
    const MAX_WARNINGS: usize = 64;
    let mut out = Vec::new();
    let mut truncated = 0usize;
    let Some(root) = ir.as_object() else {
        return out;
    };

    let mut push_warn = |path: String, message: String| {
        if out.len() < MAX_WARNINGS {
            out.push(IrIssue::new(path, message));
        } else {
            truncated += 1;
        }
    };

    let mut used_patterns = BTreeSet::new();
    if let Some(playlist) = root.get("playlist").and_then(Value::as_array) {
        for clip in playlist {
            if let Some(name) = clip.get("pattern").and_then(Value::as_str) {
                used_patterns.insert(name);
            }
        }
    }

    if let Some(patterns) = root.get("patterns").and_then(Value::as_object) {
        let mut names: Vec<&String> = patterns.keys().collect();
        names.sort();
        for name in names {
            if !used_patterns.contains(name.as_str()) {
                push_warn(
                    format!("patterns.{name}"),
                    format!("pattern \"{name}\" definito ma mai referenziato in playlist"),
                );
            }
            let Some(pobj) = patterns.get(name).and_then(Value::as_object) else {
                continue;
            };
            let Some(bars) = pobj.get("bars").and_then(as_integer).filter(|b| *b >= 1) else {
                continue;
            };
            let limit = bars as f64 * 4.0;
            if let Some(notes) = pobj.get("notes").and_then(Value::as_array) {
                for (i, nv) in notes.iter().enumerate() {
                    if let Some(beat) = nv.get("beat").and_then(is_finite_number) {
                        if beat >= limit {
                            push_warn(
                                format!("patterns.{name}.notes[{i}].beat"),
                                format!(
                                    "nota a beat {beat} >= durata pattern {limit} ({bars} battute): spilla nelle battute/ripetizioni successive (o viene scartata se oltre durationSec); usa beat locali al pattern"
                                ),
                            );
                        }
                    }
                }
            }
        }
    }

    if truncated > 0 {
        out.push(IrIssue::new(
            "",
            format!("altri {truncated} warning omessi (limite {MAX_WARNINGS})"),
        ));
    }
    out
}

/// Validates and returns a compact, stable summary suitable for `hem plan`.
pub fn plan_summary(v: &Value) -> Result<Value, Vec<IrIssue>> {
    validate(v)?;
    let root = v.as_object().expect("validated root object");
    let meta = root.get("meta").and_then(Value::as_object).expect("validated meta");
    let title = meta.get("title").and_then(Value::as_str).unwrap_or_default().to_string();
    let tempo = get_f64(meta, "tempo", 0.0);
    let bars = get_int(meta, "bars", 0);
    let time_sig = meta
        .get("timeSig")
        .and_then(Value::as_array)
        .map(|a| {
            json!([
                a.first().and_then(as_integer).unwrap_or(4),
                a.get(1).and_then(as_integer).unwrap_or(4)
            ])
        })
        .unwrap_or_else(|| json!([4, 4]));
    let duration_sec = meta
        .get("durationSec")
        .and_then(is_finite_number)
        .unwrap_or_else(|| bars as f64 * 4.0 * 60.0 / tempo);

    let mixer = root.get("mixer").and_then(Value::as_object);
    let ids_of = |key: &str| -> Vec<String> {
        mixer
            .and_then(|m| m.get(key))
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.get("id").and_then(Value::as_str).map(str::to_string))
                    .collect()
            })
            .unwrap_or_default()
    };
    let send_ids = ids_of("sends");
    let bus_ids = ids_of("buses");

    let channel_ids: Vec<String> = root
        .get("channels")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.get("id").and_then(Value::as_str).map(str::to_string))
                .collect()
        })
        .unwrap_or_default();

    let mut patterns = BTreeMap::new();
    let mut total_notes: i64 = 0;
    if let Some(pmap) = root.get("patterns").and_then(Value::as_object) {
        for (name, pat) in pmap {
            let bars = get_int(pat.as_object().expect("validated pattern"), "bars", 0);
            let notes = pat
                .get("notes")
                .and_then(Value::as_array)
                .map(|a| a.len() as i64)
                .unwrap_or(0);
            total_notes += notes;
            patterns.insert(name.clone(), json!({ "bars": bars, "notes": notes }));
        }
    }

    let mut playlist = Vec::new();
    if let Some(arr) = root.get("playlist").and_then(Value::as_array) {
        for clip in arr {
            let obj = clip.as_object().expect("validated playlist clip");
            playlist.push(json!({
                "pattern": obj.get("pattern").and_then(Value::as_str).unwrap_or_default(),
                "bar": get_int(obj, "bar", 0),
                "repeat": get_int(obj, "repeat", 1),
                "transpose": get_int(obj, "transpose", 0),
                "mute": obj.get("mute").and_then(Value::as_bool).unwrap_or(false),
            }));
        }
    }

    let mut automation = Vec::new();
    if let Some(arr) = root.get("automation").and_then(Value::as_array) {
        for entry in arr {
            let obj = entry.as_object().expect("validated automation entry");
            let points = obj.get("points").and_then(Value::as_array).map(|a| a.len() as i64).unwrap_or(0);
            automation.push(json!({
                "target": obj.get("target").and_then(Value::as_str).unwrap_or_default(),
                "points": points,
            }));
        }
    }

    let total_clips = playlist.len();
    let total_channels = channel_ids.len();
    Ok(json!({
        "irVersion": 1,
        "title": title,
        "tempo": tempo,
        "bars": bars,
        "durationSec": duration_sec,
        "timeSig": time_sig,
        "channels": channel_ids,
        "sends": send_ids,
        "buses": bus_ids,
        "patterns": patterns,
        "playlist": playlist,
        "automation": automation,
        "totals": {
            "notes": total_notes,
            "clips": total_clips,
            "channels": total_channels,
        },
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn minimal() -> Value {
        json!({
            "irVersion": 1,
            "meta": { "title": "Test", "tempo": 120, "bars": 4 }
        })
    }

    fn full() -> Value {
        json!({
            "irVersion": 1,
            "meta": { "title": "Full", "tempo": 120, "timeSig": [3, 4], "bars": 2, "durationSec": 6.5, "swing": 0.25, "unknown": true },
            "mixer": {
                "master": { "gainDb": -1.5, "ceilingDb": -0.3 },
                "sends": [
                    { "id": "verb", "type": "reverb", "params": { "room": 0.8 } },
                    { "id": "dly", "type": "delay", "params": {} }
                ],
                "buses": [ { "id": "drums", "gainDb": -2, "pan": 0.1, "insert": { "comp": true } } ]
            },
            "channels": [
                { "id": "kick", "synth": "kick", "params": {}, "bus": "drums", "gainDb": -1, "pan": 0, "sends": { "verb": 0.2 } },
                { "id": "bass", "preset": "sub", "sends": { "verb": 0.0 }, "groove": { "swing": 0.1 } }
            ],
            "patterns": {
                "arp": { "bars": 2, "notes": [
                    { "ch": "bass", "beat": 0, "dur": 0.5, "midi": 60, "freq": 0, "vel": 0.8, "accent": true },
                    { "ch": "kick", "beat": 1.5, "dur": 0.25, "freq": 0, "vel": 1.0 }
                ] },
                "drums": { "bars": 1, "notes": [
                    { "ch": "kick", "beat": 0, "dur": 0.1, "midi": null, "freq": 55.0, "vel": 1 }
                ] }
            },
            "playlist": [
                { "pattern": "drums", "bar": 0 },
                { "pattern": "arp", "bar": 2, "repeat": 2, "transpose": -12, "gainDb": -3, "mute": false }
            ],
            "automation": [
                { "target": "bass.cutoff", "points": [ { "bar": 0, "val": 200 }, { "bar": 1.5, "val": 800, "curve": "exp" }, { "bar": 1.5, "val": 900 } ] },
                { "target": "master.gain", "points": [ { "bar": 0, "val": 0, "curve": "step" } ] }
            ]
        })
    }

    #[test]
    fn valid_minimal_defaults() {
        validate(&minimal()).unwrap();
        let s = plan_summary(&minimal()).unwrap();
        assert_eq!(s["durationSec"], json!(8.0)); // 4 bars * 4 beats * 60/120
        assert_eq!(s["timeSig"], json!([4, 4]));
        assert_eq!(s["channels"], json!([]));
        assert_eq!(s["totals"], json!({ "notes": 0, "clips": 0, "channels": 0 }));
    }

    #[test]
    fn valid_full() {
        validate(&full()).unwrap();
    }

    #[test]
    fn invalid_ir_version() {
        let mut v = minimal();
        v["irVersion"] = json!(2);
        let errs = validate(&v).unwrap_err();
        assert!(errs.iter().any(|e| e.path == "irVersion"));
        let mut v = minimal();
        v.as_object_mut().unwrap().remove("irVersion");
        assert!(validate(&v).unwrap_err().iter().any(|e| e.path == "irVersion"));
    }

    #[test]
    fn invalid_meta_fields() {
        let mut v = minimal();
        v["meta"]["title"] = json!("   ");
        v["meta"]["tempo"] = json!(0);
        v["meta"]["bars"] = json!(0);
        v["meta"]["timeSig"] = json!([4, 0]);
        v["meta"]["durationSec"] = json!(-1);
        v["meta"]["swing"] = json!(0.6);
        let errs = validate(&v).unwrap_err();
        for p in ["meta.title", "meta.tempo", "meta.bars", "meta.timeSig", "meta.durationSec", "meta.swing"] {
            assert!(errs.iter().any(|e| e.path == p), "missing {p}");
        }
        assert!(errs.iter().any(|e| e.to_string().starts_with("meta.tempo: ")));
    }

    #[test]
    fn invalid_send_reference() {
        let mut v = full();
        v["channels"][1]["sends"]["nope"] = json!(0.5);
        v["channels"][0]["sends"]["verb"] = json!(1.5);
        let errs = validate(&v).unwrap_err();
        assert!(errs.iter().any(|e| e.path == "channels[1].sends.nope"));
        assert!(errs.iter().any(|e| e.path == "channels[0].sends.verb"));
    }

    #[test]
    fn invalid_bus_reference_and_insert() {
        let mut v = full();
        v["channels"][0]["bus"] = json!("missing");
        v["mixer"]["buses"][0]["insert"] = json!(5);
        let errs = validate(&v).unwrap_err();
        assert!(errs.iter().any(|e| e.path == "channels[0].bus"));
        assert!(errs.iter().any(|e| e.path == "mixer.buses[0].insert"));
    }

    #[test]
    fn invalid_unknown_pattern_and_channel() {
        let mut v = full();
        v["playlist"][1]["pattern"] = json!("ghost");
        v["patterns"]["arp"]["notes"][0]["ch"] = json!("ghost");
        let errs = validate(&v).unwrap_err();
        assert!(errs.iter().any(|e| e.path == "playlist[1].pattern"));
        assert!(errs.iter().any(|e| e.path == "patterns.arp.notes[0].ch"));
    }

    #[test]
    fn invalid_note_fields() {
        let mut v = full();
        v["patterns"]["arp"]["notes"][1]["dur"] = json!(0);
        v["patterns"]["arp"]["notes"][0]["freq"] = json!(-1);
        v["patterns"]["drums"]["notes"][0] = json!({ "ch": "kick", "beat": -1, "dur": 0.1, "midi": null, "vel": 2 });
        let errs = validate(&v).unwrap_err();
        assert!(errs.iter().any(|e| e.path == "patterns.arp.notes[1].dur"));
        assert!(errs.iter().any(|e| e.path == "patterns.arp.notes[0].freq"));
        assert!(errs.iter().any(|e| e.path == "patterns.drums.notes[0].beat"));
        assert!(errs.iter().any(|e| e.path == "patterns.drums.notes[0].vel"));
        assert!(errs.iter().any(|e| e.path == "patterns.drums.notes[0]"));
    }

    #[test]
    fn invalid_automation_monotone() {
        let mut v = full();
        v["automation"][0]["points"] = json!([
            { "bar": 2, "val": 0 },
            { "bar": 1, "val": 1 }
        ]);
        v["automation"][1]["points"] = json!([]);
        let errs = validate(&v).unwrap_err();
        assert!(errs.iter().any(|e| e.path == "automation[0].points[1].bar"));
        assert!(errs.iter().any(|e| e.path == "automation[1].points"));
    }

    #[test]
    fn invalid_duplicate_ids_and_playlist_types() {
        let mut v = full();
        v["channels"][1]["id"] = json!("kick");
        v["mixer"]["sends"][1]["id"] = json!("verb");
        v["mixer"]["sends"][0]["type"] = json!("flanger");
        v["playlist"][0]["bar"] = json!(-1);
        v["playlist"][0]["mute"] = json!("no");
        let errs = validate(&v).unwrap_err();
        assert!(errs.iter().any(|e| e.path == "channels[1].id"));
        assert!(errs.iter().any(|e| e.path == "mixer.sends[1].id"));
        assert!(errs.iter().any(|e| e.path == "mixer.sends[0].type"));
        assert!(errs.iter().any(|e| e.path == "playlist[0].bar"));
        assert!(errs.iter().any(|e| e.path == "playlist[0].mute"));
    }

    #[test]
    fn integer_fields_reject_float_encoded_integers() {
        let mut v = full();
        v["playlist"][1]["repeat"] = json!(2.0);
        v["playlist"][1]["transpose"] = json!(12.0);
        let errors = validate(&v).unwrap_err();
        assert!(errors.iter().any(|e| e.path == "playlist[1].repeat"));
        assert!(errors.iter().any(|e| e.path == "playlist[1].transpose"));
    }

    #[test]
    fn plan_summary_is_stable() {
        let v = full();
        let a = plan_summary(&v).unwrap();
        let b = plan_summary(&v).unwrap();
        assert_eq!(a, b);
        assert_eq!(a["irVersion"], json!(1));
        assert_eq!(a["title"], json!("Full"));
        assert_eq!(a["durationSec"], json!(6.5));
        assert_eq!(a["timeSig"], json!([3, 4]));
        assert_eq!(a["channels"], json!(["kick", "bass"]));
        assert_eq!(a["sends"], json!(["verb", "dly"]));
        assert_eq!(a["buses"], json!(["drums"]));
        // patterns are emitted in sorted name order
        let keys: Vec<&String> = a["patterns"].as_object().unwrap().keys().collect();
        assert_eq!(keys, vec!["arp", "drums"]);
        assert_eq!(a["patterns"]["arp"], json!({ "bars": 2, "notes": 2 }));
        assert_eq!(a["playlist"][0], json!({ "pattern": "drums", "bar": 0, "repeat": 1, "transpose": 0, "mute": false }));
        assert_eq!(a["playlist"][1], json!({ "pattern": "arp", "bar": 2, "repeat": 2, "transpose": -12, "mute": false }));
        assert_eq!(a["automation"][0], json!({ "target": "bass.cutoff", "points": 3 }));
        assert_eq!(a["automation"][1], json!({ "target": "master.gain", "points": 1 }));
        assert_eq!(a["totals"], json!({ "notes": 3, "clips": 2, "channels": 2 }));
        let text = serde_json::to_string(&a).unwrap();
        assert_eq!(text, serde_json::to_string(&plan_summary(&full()).unwrap()).unwrap());
    }

    #[test]
    fn warnings_flag_unused_patterns_and_out_of_range_beats() {
        let mut v = full();
        assert!(warnings(&v).is_empty(), "expected no warnings for full()");

        v["patterns"]["orphan"] = json!({
            "bars": 2,
            "notes": [
                { "ch": "kick", "beat": 8.0, "dur": 0.5, "midi": null, "freq": 0, "vel": 0.9 }
            ]
        });
        let w = warnings(&v);
        assert!(w.iter().any(|i| i.path == "patterns.orphan"), "missing unused pattern warning: {w:?}");
        assert!(
            w.iter().any(|i| i.path == "patterns.orphan.notes[0].beat"),
            "missing out-of-range beat warning: {w:?}"
        );
    }
}

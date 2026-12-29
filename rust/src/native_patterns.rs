//! Native bounded, deterministic pattern evaluator (`nativePatternVersion: 1`).
//!
//! Lowers closed JSON AST patterns into standard ProjectIR v1 `patterns.<name>.notes`
//! using exact `i128` rationals, without executing JavaScript callbacks.
//! See `docs/native-patterns.md` for the full specification.

use serde_json::{Map, Value, json};
use std::collections::{BTreeMap, BTreeSet};

pub const MAX_DEPTH: usize = 32;
pub const MAX_NODES: usize = 4_096;
pub const MAX_EVALS: usize = 1_000_000;
pub const MAX_EVENTS: usize = 65_536;
pub const MAX_FACTOR: i64 = 64;
pub const MAX_DEN: i128 = 1_000_000_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NativePatternError {
    pub kind: &'static str,
    pub path: String,
    pub message: String,
}

impl NativePatternError {
    fn new(kind: &'static str, path: impl Into<String>, message: impl Into<String>) -> Self {
        Self { kind, path: path.into(), message: message.into() }
    }

    fn validation(path: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new("NativePatternError", path, message)
    }

    fn limit(path: impl Into<String>, message: impl Into<String>) -> Self {
        Self::new("LimitExceeded", path, message)
    }
}

impl std::fmt::Display for NativePatternError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        if self.path.is_empty() {
            write!(f, "{}: {}", self.kind, self.message)
        } else {
            write!(f, "{}: {}: {}", self.kind, self.path, self.message)
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Rat {
    num: i128,
    den: i128,
}

impl Rat {
    const ZERO: Self = Self { num: 0, den: 1 };

    fn from_i64(n: i64) -> Self {
        Self { num: n as i128, den: 1 }
    }

    fn new(num: i128, den: i128, path: &str) -> Result<Self, NativePatternError> {
        if den == 0 {
            return Err(NativePatternError::validation(path, "rational denominator is zero"));
        }
        let (n, d) = if den < 0 {
            (num.checked_neg().ok_or_else(|| overflow(path))?, den.checked_neg().ok_or_else(|| overflow(path))?)
        } else {
            (num, den)
        };
        if n == 0 {
            return Ok(Self::ZERO);
        }
        let g = gcd(n.unsigned_abs(), d.unsigned_abs()) as i128;
        let rn = n / g;
        let rd = d / g;
        if rd > MAX_DEN {
            return Err(NativePatternError::limit(
                path,
                format!("rational denominator {rd} exceeds max {MAX_DEN}"),
            ));
        }
        Ok(Self { num: rn, den: rd })
    }

    fn add(self, other: Self, path: &str) -> Result<Self, NativePatternError> {
        let g = gcd(self.den.unsigned_abs(), other.den.unsigned_abs()) as i128;
        let l = (self.den / g).checked_mul(other.den).ok_or_else(|| overflow(path))?;
        let a = self.num.checked_mul(other.den / g).ok_or_else(|| overflow(path))?;
        let b = other.num.checked_mul(self.den / g).ok_or_else(|| overflow(path))?;
        Self::new(a.checked_add(b).ok_or_else(|| overflow(path))?, l, path)
    }

    fn sub(self, other: Self, path: &str) -> Result<Self, NativePatternError> {
        let neg = Self { num: other.num.checked_neg().ok_or_else(|| overflow(path))?, den: other.den };
        self.add(neg, path)
    }

    fn mul(self, other: Self, path: &str) -> Result<Self, NativePatternError> {
        let g1 = gcd(self.num.unsigned_abs(), other.den.unsigned_abs()) as i128;
        let g2 = gcd(other.num.unsigned_abs(), self.den.unsigned_abs()) as i128;
        let n = (self.num / g1).checked_mul(other.num / g2).ok_or_else(|| overflow(path))?;
        let d = (self.den / g2).checked_mul(other.den / g1).ok_or_else(|| overflow(path))?;
        Self::new(n, d, path)
    }

    fn div_usize(self, k: usize, path: &str) -> Result<Self, NativePatternError> {
        if k == 0 {
            return Err(NativePatternError::validation(path, "division by zero"));
        }
        let d = self.den.checked_mul(k as i128).ok_or_else(|| overflow(path))?;
        Self::new(self.num, d, path)
    }

    fn to_f64(self) -> f64 {
        self.num as f64 / self.den as f64
    }

    fn cmp_exact(self, other: Self) -> std::cmp::Ordering {
        // Use wide cross product safely via f64 fallback only if i128 overflows.
        match (self.num.checked_mul(other.den), other.num.checked_mul(self.den)) {
            (Some(a), Some(b)) => a.cmp(&b),
            _ => self.to_f64().total_cmp(&other.to_f64()),
        }
    }

    fn max(self, other: Self) -> Self {
        if self.cmp_exact(other).is_ge() { self } else { other }
    }

    fn min(self, other: Self) -> Self {
        if self.cmp_exact(other).is_le() { self } else { other }
    }
}

fn overflow(path: &str) -> NativePatternError {
    NativePatternError::limit(path, "rational arithmetic overflow")
}

fn gcd(mut a: u128, mut b: u128) -> u128 {
    while b != 0 {
        let t = a % b;
        a = b;
        b = t;
    }
    a
}

fn fnv1a_pick_index(seed: u32, cycle: i64, slot_path: &str, len: usize) -> usize {
    let mut hash: u32 = 2_166_136_261u32 ^ seed;
    let key = format!("{cycle}:{slot_path}");
    for b in key.as_bytes() {
        hash ^= *b as u32;
        hash = hash.wrapping_mul(16_777_619u32);
    }
    (hash as usize) % len
}

fn parse_note_to_midi(name: &str, path: &str) -> Result<i64, NativePatternError> {
    let s = name.trim();
    let mut chars = s.chars();
    let base = match chars.next().map(|c| c.to_ascii_lowercase()) {
        Some('c') => 0,
        Some('d') => 2,
        Some('e') => 4,
        Some('f') => 5,
        Some('g') => 7,
        Some('a') => 9,
        Some('b') => 11,
        _ => {
            return Err(NativePatternError::validation(
                path,
                format!("invalid note name \"{name}\""),
            ));
        }
    };
    let rest = chars.as_str();
    let (acc, oct_str) = if let Some(r) = rest.strip_prefix('#') {
        (1, r)
    } else if let Some(r) = rest.strip_prefix('b').or_else(|| rest.strip_prefix('B')) {
        (-1, r)
    } else {
        (0, rest)
    };
    if oct_str.is_empty() {
        return Err(NativePatternError::validation(
            path,
            format!("invalid note name \"{name}\" (missing octave)"),
        ));
    }
    let octave: i64 = oct_str.parse().map_err(|_| {
        NativePatternError::validation(path, format!("invalid note octave in \"{name}\""))
    })?;
    if !(-1..=9).contains(&octave) {
        return Err(NativePatternError::validation(
            path,
            format!("note octave {octave} out of range -1..=9 in \"{name}\""),
        ));
    }
    let midi = (octave + 1) * 12 + base + acc;
    if !(0..=127).contains(&midi) {
        return Err(NativePatternError::validation(
            path,
            format!("note \"{name}\" maps to MIDI {midi} outside 0..=127"),
        ));
    }
    Ok(midi)
}

fn as_strict_int(v: &Value) -> Option<i64> {
    match v {
        Value::Number(n) => n.as_i64().or_else(|| n.as_u64().and_then(|u| i64::try_from(u).ok())),
        _ => None,
    }
}

fn as_strict_u32(v: &Value) -> Option<u32> {
    as_strict_int(v).and_then(|i| u32::try_from(i).ok())
}

fn as_finite_f64(v: &Value) -> Option<f64> {
    v.as_f64().filter(|n| n.is_finite())
}

fn reject_unknown_fields(
    obj: &Map<String, Value>,
    allowed: &[&str],
    path: &str,
) -> Result<(), NativePatternError> {
    for k in obj.keys() {
        if !allowed.contains(&k.as_str()) {
            return Err(NativePatternError::validation(
                format!("{path}.{k}"),
                format!(
                    "unknown field \"{k}\" in nativePatternVersion: 1 node (for custom JS/Strudel callbacks, use explicit fromStrudel legacy route)"
                ),
            ));
        }
    }
    Ok(())
}

#[derive(Debug, Clone)]
enum Node {
    Rest,
    Atom {
        ch: String,
        midi: Option<f64>,
        freq: f64,
        vel: f64,
        accent: bool,
        tie: bool,
        seed: u32,
    },
    Seq(Vec<Node>),
    Stack(Vec<Node>),
    Rev(Box<Node>),
    Every {
        period: i64,
        offset: i64,
        transform: Transform,
        body: Box<Node>,
    },
    Pick {
        seed: u32,
        items: Vec<Node>,
    },
}

#[derive(Debug, Clone)]
enum Transform {
    Rev,
    Fast(i64),
    Slow(i64),
    Transpose(i64),
    Gain(f64),
    Seed(u32),
}

struct ParseCtx<'a> {
    channels: &'a BTreeSet<String>,
    nodes: usize,
}

impl<'a> ParseCtx<'a> {
    fn parse_node(&mut self, v: &Value, path: &str, depth: usize) -> Result<Node, NativePatternError> {
        if depth > MAX_DEPTH {
            return Err(NativePatternError::limit(
                path,
                format!("AST nesting depth exceeds max {MAX_DEPTH}"),
            ));
        }
        self.nodes += 1;
        if self.nodes > MAX_NODES {
            return Err(NativePatternError::limit(
                path,
                format!("AST node count exceeds max {MAX_NODES}"),
            ));
        }
        let obj = v.as_object().ok_or_else(|| {
            NativePatternError::validation(path, "pattern node must be a JSON object")
        })?;
        if obj.contains_key("queryArc") {
            return Err(NativePatternError::validation(
                path,
                "queryArc objects are not supported in nativePatternVersion: 1; use explicit fromStrudel legacy route",
            ));
        }
        let kind = obj
            .get("kind")
            .and_then(Value::as_str)
            .ok_or_else(|| NativePatternError::validation(format!("{path}.kind"), "missing string field \"kind\""))?;

        match kind {
            "rest" => {
                reject_unknown_fields(obj, &["kind"], path)?;
                Ok(Node::Rest)
            }
            "atom" => {
                reject_unknown_fields(
                    obj,
                    &["kind", "ch", "note", "midi", "freq", "vel", "accent", "tie", "seed"],
                    path,
                )?;
                let ch = obj
                    .get("ch")
                    .and_then(Value::as_str)
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| {
                        NativePatternError::validation(format!("{path}.ch"), "required non-empty channel id")
                    })?;
                if !self.channels.contains(ch) {
                    return Err(NativePatternError::validation(
                        format!("{path}.ch"),
                        format!("unknown channel \"{ch}\""),
                    ));
                }
                let pitch_fields = ["note", "midi", "freq"]
                    .iter()
                    .filter(|k| obj.get(**k).is_some_and(|x| !x.is_null()))
                    .count();
                if pitch_fields > 1 {
                    return Err(NativePatternError::validation(
                        path,
                        "atom accepts at most one of note, midi, or freq",
                    ));
                }
                let (midi, freq) = if let Some(nv) = obj.get("note").filter(|x| !x.is_null()) {
                    let s = nv.as_str().ok_or_else(|| {
                        NativePatternError::validation(format!("{path}.note"), "note must be a string")
                    })?;
                    (Some(parse_note_to_midi(s, &format!("{path}.note"))? as f64), 0.0)
                } else if let Some(mv) = obj.get("midi").filter(|x| !x.is_null()) {
                    let m = as_finite_f64(mv).ok_or_else(|| {
                        NativePatternError::validation(format!("{path}.midi"), "midi must be a finite number")
                    })?;
                    (Some(m), 0.0)
                } else if let Some(fv) = obj.get("freq").filter(|x| !x.is_null()) {
                    let f = as_finite_f64(fv).filter(|x| *x >= 0.0).ok_or_else(|| {
                        NativePatternError::validation(format!("{path}.freq"), "freq must be a finite number >= 0")
                    })?;
                    (None, f)
                } else {
                    (None, 0.0)
                };

                let vel = match obj.get("vel") {
                    None => 0.9,
                    Some(x) => as_finite_f64(x)
                        .filter(|n| (0.0..=1.0).contains(n))
                        .ok_or_else(|| {
                            NativePatternError::validation(format!("{path}.vel"), "vel must be in 0..=1")
                        })?,
                };
                let accent = match obj.get("accent") {
                    None => false,
                    Some(x) => x.as_bool().ok_or_else(|| {
                        NativePatternError::validation(format!("{path}.accent"), "accent must be a boolean")
                    })?,
                };
                let tie = match obj.get("tie") {
                    None => false,
                    Some(x) => x.as_bool().ok_or_else(|| {
                        NativePatternError::validation(format!("{path}.tie"), "tie must be a boolean")
                    })?,
                };
                let seed = match obj.get("seed") {
                    None => 0,
                    Some(x) => as_strict_u32(x).ok_or_else(|| {
                        NativePatternError::validation(format!("{path}.seed"), "seed must be an integer u32")
                    })?,
                };
                Ok(Node::Atom { ch: ch.to_string(), midi, freq, vel, accent, tie, seed })
            }
            "seq" => {
                reject_unknown_fields(obj, &["kind", "items"], path)?;
                let items = self.parse_items(obj, path, depth)?;
                Ok(Node::Seq(items))
            }
            "stack" => {
                reject_unknown_fields(obj, &["kind", "items"], path)?;
                let items = self.parse_items(obj, path, depth)?;
                Ok(Node::Stack(items))
            }
            "rev" => {
                reject_unknown_fields(obj, &["kind", "body"], path)?;
                let bv = obj.get("body").ok_or_else(|| {
                    NativePatternError::validation(format!("{path}.body"), "missing field \"body\"")
                })?;
                let body = self.parse_node(bv, &format!("{path}.body"), depth + 1)?;
                Ok(Node::Rev(Box::new(body)))
            }
            "every" => {
                reject_unknown_fields(obj, &["kind", "period", "offset", "transform", "body"], path)?;
                let period = obj
                    .get("period")
                    .and_then(as_strict_int)
                    .filter(|n| *n >= 1)
                    .ok_or_else(|| {
                        NativePatternError::validation(format!("{path}.period"), "period must be an integer >= 1")
                    })?;
                let offset = match obj.get("offset") {
                    None => 0,
                    Some(x) => as_strict_int(x).filter(|n| *n >= 0).ok_or_else(|| {
                        NativePatternError::validation(format!("{path}.offset"), "offset must be an integer >= 0")
                    })?,
                };
                let tv = obj.get("transform").ok_or_else(|| {
                    NativePatternError::validation(format!("{path}.transform"), "missing field \"transform\"")
                })?;
                let transform = parse_transform(tv, &format!("{path}.transform"))?;
                let bv = obj.get("body").ok_or_else(|| {
                    NativePatternError::validation(format!("{path}.body"), "missing field \"body\"")
                })?;
                let body = self.parse_node(bv, &format!("{path}.body"), depth + 1)?;
                Ok(Node::Every { period, offset, transform, body: Box::new(body) })
            }
            "pick" => {
                reject_unknown_fields(obj, &["kind", "seed", "items"], path)?;
                let seed = obj.get("seed").and_then(as_strict_u32).ok_or_else(|| {
                    NativePatternError::validation(format!("{path}.seed"), "seed must be an integer u32")
                })?;
                let items = self.parse_items(obj, path, depth)?;
                Ok(Node::Pick { seed, items })
            }
            other => Err(NativePatternError::validation(
                format!("{path}.kind"),
                format!(
                    "unsupported node kind \"{other}\" in nativePatternVersion: 1; use explicit fromStrudel legacy route for arbitrary Strudel patterns"
                ),
            )),
        }
    }

    fn parse_items(
        &mut self,
        obj: &Map<String, Value>,
        path: &str,
        depth: usize,
    ) -> Result<Vec<Node>, NativePatternError> {
        let arr = obj
            .get("items")
            .and_then(Value::as_array)
            .ok_or_else(|| NativePatternError::validation(format!("{path}.items"), "items must be an array"))?;
        if arr.is_empty() {
            return Err(NativePatternError::validation(
                format!("{path}.items"),
                "items array must not be empty",
            ));
        }
        let mut out = Vec::with_capacity(arr.len());
        for (i, item) in arr.iter().enumerate() {
            out.push(self.parse_node(item, &format!("{path}.items[{i}]"), depth + 1)?);
        }
        Ok(out)
    }
}

fn parse_transform(v: &Value, path: &str) -> Result<Transform, NativePatternError> {
    let obj = v.as_object().ok_or_else(|| {
        NativePatternError::validation(path, "transform must be a JSON object")
    })?;
    let op = obj
        .get("op")
        .and_then(Value::as_str)
        .ok_or_else(|| NativePatternError::validation(format!("{path}.op"), "missing string field \"op\""))?;
    match op {
        "rev" => {
            reject_unknown_fields(obj, &["op"], path)?;
            Ok(Transform::Rev)
        }
        "fast" => {
            reject_unknown_fields(obj, &["op", "factor"], path)?;
            let factor = obj
                .get("factor")
                .and_then(as_strict_int)
                .filter(|n| (1..=MAX_FACTOR).contains(n))
                .ok_or_else(|| {
                    NativePatternError::validation(
                        format!("{path}.factor"),
                        format!("fast factor must be an integer in 1..={MAX_FACTOR}"),
                    )
                })?;
            Ok(Transform::Fast(factor))
        }
        "slow" => {
            reject_unknown_fields(obj, &["op", "factor"], path)?;
            let factor = obj
                .get("factor")
                .and_then(as_strict_int)
                .filter(|n| (1..=MAX_FACTOR).contains(n))
                .ok_or_else(|| {
                    NativePatternError::validation(
                        format!("{path}.factor"),
                        format!("slow factor must be an integer in 1..={MAX_FACTOR}"),
                    )
                })?;
            Ok(Transform::Slow(factor))
        }
        "transpose" => {
            reject_unknown_fields(obj, &["op", "semitones"], path)?;
            let semitones = obj.get("semitones").and_then(as_strict_int).ok_or_else(|| {
                NativePatternError::validation(format!("{path}.semitones"), "semitones must be an integer")
            })?;
            Ok(Transform::Transpose(semitones))
        }
        "gain" => {
            reject_unknown_fields(obj, &["op", "factor"], path)?;
            let factor = obj
                .get("factor")
                .and_then(as_finite_f64)
                .filter(|n| *n >= 0.0)
                .ok_or_else(|| {
                    NativePatternError::validation(format!("{path}.factor"), "gain factor must be a finite number >= 0")
                })?;
            Ok(Transform::Gain(factor))
        }
        "seed" => {
            reject_unknown_fields(obj, &["op", "value"], path)?;
            let value = obj.get("value").and_then(as_strict_u32).ok_or_else(|| {
                NativePatternError::validation(format!("{path}.value"), "seed value must be an integer u32")
            })?;
            Ok(Transform::Seed(value))
        }
        other => Err(NativePatternError::validation(
            format!("{path}.op"),
            format!(
                "unsupported transform op \"{other}\" in nativePatternVersion: 1; use explicit fromStrudel legacy route for arbitrary callbacks"
            ),
        )),
    }
}

#[derive(Debug, Clone)]
struct Emitted {
    begin: Rat,
    end: Rat,
    ch: String,
    midi: Option<f64>,
    freq: f64,
    vel: f64,
    accent: bool,
    tie: bool,
    seed: u32,
    emission_index: usize,
}

#[derive(Debug, Clone, Copy)]
struct ActiveTransform {
    transpose: i64,
    gain: f64,
    seed_override: Option<u32>,
}

impl Default for ActiveTransform {
    fn default() -> Self {
        Self { transpose: 0, gain: 1.0, seed_override: None }
    }
}

struct EvalCtx {
    evals: usize,
    emission_index: usize,
}

impl EvalCtx {
    fn charge(&mut self, path: &str) -> Result<(), NativePatternError> {
        self.evals += 1;
        if self.evals > MAX_EVALS {
            return Err(NativePatternError::limit(
                path,
                format!("node evaluations exceed max {MAX_EVALS}"),
            ));
        }
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    fn eval_node(
        &mut self,
        node: &Node,
        s0: Rat,
        s1: Rat,
        win_start: Rat,
        win_end: Rat,
        cycle: i64,
        slot_path: &str,
        tr: ActiveTransform,
        out: &mut Vec<Emitted>,
        err_path: &str,
    ) -> Result<(), NativePatternError> {
        self.charge(err_path)?;
        match node {
            Node::Rest => Ok(()),
            Node::Atom { ch, midi, freq, vel, accent, tie, seed } => {
                let b = s0.max(win_start);
                let e = s1.min(win_end);
                if b.cmp_exact(e).is_ge() {
                    return Ok(());
                }
                let (out_midi, out_freq) = if let Some(m) = midi {
                    (Some(*m + tr.transpose as f64), 0.0)
                } else if *freq > 0.0 && tr.transpose != 0 {
                    (None, *freq * 2f64.powf(tr.transpose as f64 / 12.0))
                } else {
                    (None, *freq)
                };
                let out_vel = (*vel * tr.gain).clamp(0.0, 1.0);
                let out_seed = if *seed != 0 {
                    *seed
                } else {
                    tr.seed_override.unwrap_or(0)
                };
                let idx = self.emission_index;
                self.emission_index += 1;
                if out.len() >= MAX_EVENTS {
                    return Err(NativePatternError::limit(
                        err_path,
                        format!("emitted event count exceeds max {MAX_EVENTS}"),
                    ));
                }
                out.push(Emitted {
                    begin: b,
                    end: e,
                    ch: ch.clone(),
                    midi: out_midi,
                    freq: out_freq,
                    vel: out_vel,
                    accent: *accent,
                    tie: *tie,
                    seed: out_seed,
                    emission_index: idx,
                });
                Ok(())
            }
            Node::Seq(items) => {
                let len = items.len();
                let span = s1.sub(s0, err_path)?;
                let step = span.div_usize(len, err_path)?;
                let mut cur = s0;
                for (i, item) in items.iter().enumerate() {
                    let next = if i + 1 == len { s1 } else { cur.add(step, err_path)? };
                    let sub_path = format!("{slot_path}/{i}");
                    self.eval_node(item, cur, next, win_start, win_end, cycle, &sub_path, tr, out, err_path)?;
                    cur = next;
                }
                Ok(())
            }
            Node::Stack(items) => {
                for (i, item) in items.iter().enumerate() {
                    let sub_path = format!("{slot_path}+{i}");
                    self.eval_node(item, s0, s1, win_start, win_end, cycle, &sub_path, tr, out, err_path)?;
                }
                Ok(())
            }
            Node::Rev(body) => {
                let mut inner = Vec::new();
                let sub_path = format!("{slot_path}R");
                self.eval_node(body, s0, s1, win_start, win_end, cycle, &sub_path, tr, &mut inner, err_path)?;
                let sum = s0.add(s1, err_path)?;
                for mut ev in inner {
                    let nb = sum.sub(ev.end, err_path)?;
                    let ne = sum.sub(ev.begin, err_path)?;
                    let b = nb.max(win_start);
                    let e = ne.min(win_end);
                    if b.cmp_exact(e).is_lt() {
                        ev.begin = b;
                        ev.end = e;
                        out.push(ev);
                    }
                }
                Ok(())
            }
            Node::Every { period, offset, transform, body } => {
                let applies = (cycle.rem_euclid(*period)) == (offset.rem_euclid(*period));
                if !applies {
                    return self.eval_node(body, s0, s1, win_start, win_end, cycle, slot_path, tr, out, err_path);
                }
                match transform {
                    Transform::Rev => {
                        let mut inner = Vec::new();
                        let sub_path = format!("{slot_path}R");
                        self.eval_node(body, s0, s1, win_start, win_end, cycle, &sub_path, tr, &mut inner, err_path)?;
                        let sum = s0.add(s1, err_path)?;
                        for mut ev in inner {
                            let nb = sum.sub(ev.end, err_path)?;
                            let ne = sum.sub(ev.begin, err_path)?;
                            let b = nb.max(win_start);
                            let e = ne.min(win_end);
                            if b.cmp_exact(e).is_lt() {
                                ev.begin = b;
                                ev.end = e;
                                out.push(ev);
                            }
                        }
                        Ok(())
                    }
                    Transform::Fast(factor) => {
                        let f = *factor as usize;
                        let span = s1.sub(s0, err_path)?;
                        let step = span.div_usize(f, err_path)?;
                        let mut cur = s0;
                        for i in 0..f {
                            let next = if i + 1 == f { s1 } else { cur.add(step, err_path)? };
                            let sub_path = format!("{slot_path}F{i}");
                            self.eval_node(body, cur, next, win_start, win_end, cycle, &sub_path, tr, out, err_path)?;
                            cur = next;
                        }
                        Ok(())
                    }
                    Transform::Slow(factor) => {
                        let f = Rat::from_i64(*factor);
                        let rem = Rat::from_i64(cycle.rem_euclid(*factor));
                        let span = s1.sub(s0, err_path)?;
                        let phase = span.mul(rem, err_path)?;
                        let stretched_s0 = s0.sub(phase, err_path)?;
                        let stretched_s1 = stretched_s0.add(span.mul(f, err_path)?, err_path)?;
                        let sub_path = format!("{slot_path}S{factor}");
                        self.eval_node(body, stretched_s0, stretched_s1, win_start, win_end, cycle, &sub_path, tr, out, err_path)
                    }
                    Transform::Transpose(semitones) => {
                        let mut nt = tr;
                        nt.transpose = nt.transpose.saturating_add(*semitones);
                        self.eval_node(body, s0, s1, win_start, win_end, cycle, slot_path, nt, out, err_path)
                    }
                    Transform::Gain(factor) => {
                        let mut nt = tr;
                        nt.gain *= *factor;
                        self.eval_node(body, s0, s1, win_start, win_end, cycle, slot_path, nt, out, err_path)
                    }
                    Transform::Seed(value) => {
                        let mut nt = tr;
                        nt.seed_override = Some(*value);
                        self.eval_node(body, s0, s1, win_start, win_end, cycle, slot_path, nt, out, err_path)
                    }
                }
            }
            Node::Pick { seed, items } => {
                let idx = fnv1a_pick_index(*seed, cycle, slot_path, items.len());
                let sub_path = format!("{slot_path}?{idx}");
                self.eval_node(&items[idx], s0, s1, win_start, win_end, cycle, &sub_path, tr, out, err_path)
            }
        }
    }
}

fn sort_emitted(events: &mut [Emitted], path: &str) {
    events.sort_by(|a, b| {
        a.begin
            .cmp_exact(b.begin)
            .then_with(|| {
                let da = a.end.sub(a.begin, path).unwrap_or(Rat::ZERO);
                let db = b.end.sub(b.begin, path).unwrap_or(Rat::ZERO);
                da.cmp_exact(db)
            })
            .then_with(|| a.ch.cmp(&b.ch))
            .then_with(|| {
                let ma = a.midi.unwrap_or(-1.0);
                let mb = b.midi.unwrap_or(-1.0);
                ma.total_cmp(&mb)
            })
            .then_with(|| a.freq.total_cmp(&b.freq))
            .then_with(|| a.emission_index.cmp(&b.emission_index))
    });
}

fn resolve_ties(events: Vec<Emitted>) -> Vec<Emitted> {
    let mut out: Vec<Emitted> = Vec::with_capacity(events.len());
    let mut last_by_ch: BTreeMap<String, usize> = BTreeMap::new();
    for ev in events {
        if ev.tie {
            if let Some(&prev_idx) = last_by_ch.get(&ev.ch) {
                let prev = &mut out[prev_idx];
                if prev.end.cmp_exact(ev.begin).is_eq()
                    && prev.midi == ev.midi
                    && prev.freq == ev.freq
                    && prev.accent == ev.accent
                {
                    prev.end = ev.end;
                    continue;
                }
            }
        }
        let idx = out.len();
        last_by_ch.insert(ev.ch.clone(), idx);
        out.push(ev);
    }
    out
}

fn lower_pattern(
    pobj: &Map<String, Value>,
    path: &str,
    channels: &BTreeSet<String>,
    eval_ctx: &mut EvalCtx,
) -> Result<Value, NativePatternError> {
    let ver = pobj.get("nativePatternVersion").ok_or_else(|| {
        NativePatternError::validation(
            format!("{path}.nativePatternVersion"),
            "missing nativePatternVersion: 1",
        )
    })?;
    if as_strict_int(ver) != Some(1) {
        return Err(NativePatternError::validation(
            format!("{path}.nativePatternVersion"),
            "unsupported nativePatternVersion (expected integer 1)",
        ));
    }
    if pobj.contains_key("notes") {
        return Err(NativePatternError::validation(
            path,
            "pattern cannot define both \"expr\" and \"notes\"",
        ));
    }
    let expr = pobj.get("expr").ok_or_else(|| {
        NativePatternError::validation(format!("{path}.expr"), "missing field \"expr\"")
    })?;
    let bars = pobj
        .get("bars")
        .and_then(as_strict_int)
        .filter(|b| *b >= 1)
        .ok_or_else(|| {
            NativePatternError::validation(format!("{path}.bars"), "bars must be an integer >= 1")
        })?;

    let mut parse_ctx = ParseCtx { channels, nodes: 0 };
    let ast = parse_ctx.parse_node(expr, &format!("{path}.expr"), 0)?;

    let mut raw_events = Vec::new();
    for cycle in 0..bars {
        let s0 = Rat::from_i64(cycle);
        let s1 = Rat::from_i64(cycle + 1);
        let slot_path = format!("c{cycle}");
        eval_ctx.eval_node(
            &ast,
            s0,
            s1,
            s0,
            s1,
            cycle,
            &slot_path,
            ActiveTransform::default(),
            &mut raw_events,
            path,
        )?;
    }

    sort_emitted(&mut raw_events, path);
    let mut events = resolve_ties(raw_events);
    sort_emitted(&mut events, path);
    let four = Rat::from_i64(4);

    if events.len() > MAX_EVENTS {
        return Err(NativePatternError::limit(
            path,
            format!("lowered note count {} exceeds max {MAX_EVENTS}", events.len()),
        ));
    }

    let mut notes_json = Vec::with_capacity(events.len());
    for ev in events {
        let beat = ev.begin.mul(four, path)?.to_f64();
        let dur = ev.end.sub(ev.begin, path)?.mul(four, path)?.to_f64();
        let mut obj = Map::new();
        obj.insert("ch".into(), json!(ev.ch));
        obj.insert("beat".into(), json!(beat));
        obj.insert("dur".into(), json!(dur));
        obj.insert("midi".into(), match ev.midi { Some(m) => json!(m), None => Value::Null });
        obj.insert("freq".into(), json!(ev.freq));
        obj.insert("vel".into(), json!(ev.vel));
        obj.insert("accent".into(), json!(ev.accent));
        if ev.seed != 0 {
            obj.insert("seed".into(), json!(ev.seed));
        }
        notes_json.push(Value::Object(obj));
    }

    Ok(Value::Array(notes_json))
}

/// Lowers any `nativePatternVersion: 1` patterns inside a ProjectIR JSON value
/// into standard `patterns.<name>.notes` arrays in place.
/// Patterns without `nativePatternVersion` or `expr` are left untouched.
pub fn lower_project_patterns(ir: &mut Value) -> Result<(), NativePatternError> {
    let Some(root) = ir.as_object_mut() else {
        return Ok(());
    };
    let channels: BTreeSet<String> = root
        .get("channels")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|c| c.get("id").and_then(Value::as_str).map(str::to_string))
                .collect()
        })
        .unwrap_or_default();

    let Some(patterns) = root.get_mut("patterns").and_then(Value::as_object_mut) else {
        return Ok(());
    };

    let mut eval_ctx = EvalCtx { evals: 0, emission_index: 0 };
    let mut total_notes = 0usize;
    let names: Vec<String> = patterns.keys().cloned().collect();
    for name in names {
        let Some(pobj) = patterns.get(&name).and_then(Value::as_object) else {
            continue;
        };
        if !pobj.contains_key("nativePatternVersion") && !pobj.contains_key("expr") {
            continue;
        }
        let path = format!("patterns.{name}");
        let lowered = lower_pattern(pobj, &path, &channels, &mut eval_ctx)?;
        if let Some(arr) = lowered.as_array() {
            total_notes += arr.len();
            if total_notes > MAX_EVENTS {
                return Err(NativePatternError::limit(
                    &path,
                    format!("project lowered note count {total_notes} exceeds max {MAX_EVENTS}"),
                ));
            }
        }
        if let Some(pmut) = patterns.get_mut(&name).and_then(Value::as_object_mut) {
            pmut.remove("nativePatternVersion");
            pmut.remove("expr");
            pmut.insert("notes".into(), lowered);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base_ir(pattern: Value) -> Value {
        json!({
            "irVersion": 1,
            "meta": { "title": "Native", "tempo": 120, "bars": 2, "timeSig": [4, 4] },
            "channels": [
                { "id": "lead", "preset": "lead" },
                { "id": "kick", "preset": "kick" },
                { "id": "bass", "preset": "sub_bass" },
                { "id": "hat", "preset": "hat" }
            ],
            "patterns": { "p": pattern },
            "playlist": [{ "pattern": "p", "bar": 0 }]
        })
    }

    #[test]
    fn example_6_1_rests_nested_and_triplets() {
        let mut ir = base_ir(json!({
            "bars": 1,
            "nativePatternVersion": 1,
            "expr": {
                "kind": "seq",
                "items": [
                    { "kind": "atom", "ch": "lead", "note": "c4" },
                    { "kind": "seq", "items": [
                        { "kind": "atom", "ch": "lead", "note": "e4" },
                        { "kind": "atom", "ch": "lead", "note": "g4" }
                    ] },
                    { "kind": "rest" },
                    { "kind": "atom", "ch": "lead", "note": "a4" }
                ]
            }
        }));
        lower_project_patterns(&mut ir).unwrap();
        let notes = ir["patterns"]["p"]["notes"].as_array().unwrap();
        let summary: Vec<(f64, f64, f64)> = notes
            .iter()
            .map(|n| (n["beat"].as_f64().unwrap(), n["dur"].as_f64().unwrap(), n["midi"].as_f64().unwrap()))
            .collect();
        assert_eq!(summary, vec![(0.0, 1.0, 60.0), (1.0, 0.5, 64.0), (1.5, 0.5, 67.0), (3.0, 1.0, 69.0)]);

        let mut trip = base_ir(json!({
            "bars": 1,
            "nativePatternVersion": 1,
            "expr": {
                "kind": "seq",
                "items": [
                    { "kind": "seq", "items": [
                        { "kind": "atom", "ch": "lead", "note": "c4" },
                        { "kind": "atom", "ch": "lead", "note": "d4" },
                        { "kind": "atom", "ch": "lead", "note": "e4" }
                    ] },
                    { "kind": "rest" }
                ]
            }
        }));
        lower_project_patterns(&mut trip).unwrap();
        let tnotes = trip["patterns"]["p"]["notes"].as_array().unwrap();
        assert_eq!(tnotes.len(), 3);
        assert!((tnotes[0]["beat"].as_f64().unwrap() - 0.0).abs() < 1e-12);
        assert!((tnotes[1]["beat"].as_f64().unwrap() - 2.0 / 3.0).abs() < 1e-12);
        assert!((tnotes[2]["beat"].as_f64().unwrap() - 4.0 / 3.0).abs() < 1e-12);
    }

    #[test]
    fn example_6_2_and_6_3_rev_and_every() {
        let body = json!({
            "kind": "seq",
            "items": [
                { "kind": "atom", "ch": "lead", "note": "c4" },
                { "kind": "seq", "items": [
                    { "kind": "atom", "ch": "lead", "note": "e4" },
                    { "kind": "atom", "ch": "lead", "note": "g4" }
                ] },
                { "kind": "rest" },
                { "kind": "atom", "ch": "lead", "note": "a4" }
            ]
        });
        let mut ir = base_ir(json!({
            "bars": 2,
            "nativePatternVersion": 1,
            "expr": {
                "kind": "every",
                "period": 2,
                "offset": 0,
                "transform": { "op": "rev" },
                "body": body
            }
        }));
        lower_project_patterns(&mut ir).unwrap();
        let notes = ir["patterns"]["p"]["notes"].as_array().unwrap();
        let summary: Vec<(f64, f64, f64)> = notes
            .iter()
            .map(|n| (n["beat"].as_f64().unwrap(), n["dur"].as_f64().unwrap(), n["midi"].as_f64().unwrap()))
            .collect();
        assert_eq!(
            summary,
            vec![
                (0.0, 1.0, 69.0),
                (2.0, 0.5, 67.0),
                (2.5, 0.5, 64.0),
                (3.0, 1.0, 60.0),
                (4.0, 1.0, 60.0),
                (5.0, 0.5, 64.0),
                (5.5, 0.5, 67.0),
                (7.0, 1.0, 69.0),
            ]
        );
    }

    #[test]
    fn example_6_4_stack_with_per_channel_tie() {
        let mut ir = base_ir(json!({
            "bars": 1,
            "nativePatternVersion": 1,
            "expr": {
                "kind": "stack",
                "items": [
                    { "kind": "seq", "items": [
                        { "kind": "atom", "ch": "kick" },
                        { "kind": "rest" },
                        { "kind": "atom", "ch": "kick" },
                        { "kind": "rest" }
                    ] },
                    { "kind": "seq", "items": [
                        { "kind": "atom", "ch": "bass", "note": "c2", "vel": 0.8 },
                        { "kind": "atom", "ch": "bass", "note": "c2", "vel": 0.8, "tie": true },
                        { "kind": "atom", "ch": "bass", "note": "eb2", "vel": 0.7 },
                        { "kind": "atom", "ch": "bass", "note": "g2", "vel": 0.75 }
                    ] }
                ]
            }
        }));
        lower_project_patterns(&mut ir).unwrap();
        let notes = ir["patterns"]["p"]["notes"].as_array().unwrap();
        let summary: Vec<(&str, f64, f64, Option<f64>)> = notes
            .iter()
            .map(|n| {
                (
                    n["ch"].as_str().unwrap(),
                    n["beat"].as_f64().unwrap(),
                    n["dur"].as_f64().unwrap(),
                    n["midi"].as_f64(),
                )
            })
            .collect();
        assert_eq!(
            summary,
            vec![
                ("kick", 0.0, 1.0, None),
                ("bass", 0.0, 2.0, Some(36.0)),
                ("bass", 2.0, 1.0, Some(39.0)),
                ("kick", 2.0, 1.0, None),
                ("bass", 3.0, 1.0, Some(43.0)),
            ]
        );
    }

    #[test]
    fn example_6_5_explicit_seeds_and_pick() {
        let mut ir = base_ir(json!({
            "bars": 2,
            "nativePatternVersion": 1,
            "expr": {
                "kind": "seq",
                "items": [
                    { "kind": "atom", "ch": "hat", "vel": 0.7, "seed": 42 },
                    { "kind": "pick", "seed": 1337, "items": [
                        { "kind": "atom", "ch": "hat", "vel": 0.5, "seed": 101 },
                        { "kind": "rest" },
                        { "kind": "atom", "ch": "hat", "vel": 0.9, "seed": 202 }
                    ] }
                ]
            }
        }));
        let mut ir2 = ir.clone();
        lower_project_patterns(&mut ir).unwrap();
        lower_project_patterns(&mut ir2).unwrap();
        assert_eq!(ir, ir2, "pick must be deterministic");
        let notes = ir["patterns"]["p"]["notes"].as_array().unwrap();
        assert_eq!(notes[0]["seed"], json!(42));
        assert!(notes.len() >= 2 && notes.len() <= 4);
    }

    #[test]
    fn rejects_invalid_and_unsupported_constructs() {
        let mut both = base_ir(json!({
            "bars": 1,
            "nativePatternVersion": 1,
            "expr": { "kind": "rest" },
            "notes": []
        }));
        assert!(lower_project_patterns(&mut both).is_err());

        let mut float_ver = base_ir(json!({
            "bars": 1,
            "nativePatternVersion": 1.0,
            "expr": { "kind": "rest" }
        }));
        assert!(lower_project_patterns(&mut float_ver).is_err());

        let mut unknown_field = base_ir(json!({
            "bars": 1,
            "nativePatternVersion": 1,
            "expr": { "kind": "rest", "extra": true }
        }));
        assert!(lower_project_patterns(&mut unknown_field).is_err());

        let mut qarc = base_ir(json!({
            "bars": 1,
            "nativePatternVersion": 1,
            "expr": { "kind": "atom", "ch": "lead", "queryArc": true }
        }));
        assert!(lower_project_patterns(&mut qarc).is_err());

        let mut bad_ch = base_ir(json!({
            "bars": 1,
            "nativePatternVersion": 1,
            "expr": { "kind": "atom", "ch": "ghost" }
        }));
        assert!(lower_project_patterns(&mut bad_ch).is_err());

        let mut bad_oct = base_ir(json!({
            "bars": 1,
            "nativePatternVersion": 1,
            "expr": { "kind": "atom", "ch": "lead", "note": "c9999999999999999999" }
        }));
        assert!(lower_project_patterns(&mut bad_oct).is_err());
    }

    #[test]
    fn slow_advances_across_cycles_and_ties_survive_rev() {
        let mut slow_ir = base_ir(json!({
            "bars": 2,
            "nativePatternVersion": 1,
            "expr": {
                "kind": "every",
                "period": 1,
                "offset": 0,
                "transform": { "op": "slow", "factor": 2 },
                "body": {
                    "kind": "seq",
                    "items": [
                        { "kind": "atom", "ch": "lead", "note": "c4" },
                        { "kind": "atom", "ch": "lead", "note": "d4" }
                    ]
                }
            }
        }));
        lower_project_patterns(&mut slow_ir).unwrap();
        let sn = slow_ir["patterns"]["p"]["notes"].as_array().unwrap();
        assert_eq!(sn.len(), 2);
        assert_eq!((sn[0]["beat"].as_f64().unwrap(), sn[0]["midi"].as_f64().unwrap()), (0.0, 60.0));
        assert_eq!((sn[1]["beat"].as_f64().unwrap(), sn[1]["midi"].as_f64().unwrap()), (4.0, 62.0));

        // Ties inside `rev` must resolve after canonical time sort.
        let mut rev_tie = base_ir(json!({
            "bars": 1,
            "nativePatternVersion": 1,
            "expr": {
                "kind": "rev",
                "body": {
                    "kind": "seq",
                    "items": [
                        { "kind": "atom", "ch": "bass", "note": "c2", "tie": true },
                        { "kind": "atom", "ch": "bass", "note": "c2" }
                    ]
                }
            }
        }));
        lower_project_patterns(&mut rev_tie).unwrap();
        let rn = rev_tie["patterns"]["p"]["notes"].as_array().unwrap();
        assert_eq!(rn.len(), 1);
        assert_eq!((rn[0]["beat"].as_f64().unwrap(), rn[0]["dur"].as_f64().unwrap()), (0.0, 4.0));
    }
}

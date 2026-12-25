//! Instrument catalog, parameter ranges, and preset/user-instrument resolution.
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;
use std::sync::OnceLock;

struct StockSpec {
    id: u16,
    name: &'static str,
    description: &'static str,
    aliases: &'static [&'static str],
}

struct ParamSpec {
    name: &'static str,
    min: f64,
    max: f64,
    off_value: Option<f64>,
    default: Option<f64>,
    unit: &'static str,
    description: &'static str,
}

struct PresetEntry {
    name: String,
    base: &'static str,
    description: String,
    params: Map<String, Value>,
}

struct Catalog {
    entries: Vec<PresetEntry>,
    by_name: BTreeMap<String, usize>,
}

struct ResolvedInstrument {
    base: &'static str,
    params: Map<String, Value>,
}

const STOCK: &[StockSpec] = &[
    StockSpec {
        id: 0,
        name: "bell",
        description: "Stock FM bell",
        aliases: &["fm_bell"],
    },
    StockSpec {
        id: 1,
        name: "epiano",
        description: "Stock FM electric piano",
        aliases: &["electric_piano", "fm_epiano"],
    },
    StockSpec {
        id: 2,
        name: "warm_pad",
        description: "Stock FM warm pad",
        aliases: &["pad", "fm_warm_pad"],
    },
    StockSpec {
        id: 3,
        name: "metallic",
        description: "Stock FM metallic texture",
        aliases: &["fm_metallic"],
    },
    StockSpec {
        id: 4,
        name: "sub_bass",
        description: "Stock sub bass",
        aliases: &["sub"],
    },
    StockSpec {
        id: 5,
        name: "acid_bass",
        description: "Stock resonant acid bass",
        aliases: &["acid"],
    },
    StockSpec {
        id: 6,
        name: "lead",
        description: "Stock synth lead",
        aliases: &["fm_lead", "va_lead"],
    },
    StockSpec {
        id: 7,
        name: "va_pad",
        description: "Stock virtual analog pad",
        aliases: &["analog_pad"],
    },
    StockSpec {
        id: 8,
        name: "pluck",
        description: "Stock plucked string",
        aliases: &["guitar", "arp", "harp"],
    },
    StockSpec {
        id: 9,
        name: "pluck_bass",
        description: "Stock plucked bass",
        aliases: &["bass"],
    },
    StockSpec {
        id: 10,
        name: "kick",
        description: "Stock kick drum",
        aliases: &["drum", "tom"],
    },
    StockSpec {
        id: 11,
        name: "snare",
        description: "Stock snare drum",
        aliases: &[],
    },
    StockSpec {
        id: 12,
        name: "clap",
        description: "Stock hand clap",
        aliases: &[],
    },
    StockSpec {
        id: 13,
        name: "hat_closed",
        description: "Stock closed hi-hat",
        aliases: &["hat", "noise", "shaker"],
    },
    StockSpec {
        id: 14,
        name: "hat_open",
        description: "Stock open hi-hat",
        aliases: &["cymbal"],
    },
    StockSpec {
        id: 15,
        name: "rim",
        description: "Stock rimshot percussion",
        aliases: &["perc"],
    },
];

const PARAMS: &[ParamSpec] = &[
    ParamSpec {
        name: "brightness",
        min: 0.0,
        max: 1.0,
        off_value: None,
        default: Some(0.5),
        unit: "normalized",
        description: "Timbral brightness macro",
    },
    ParamSpec {
        name: "space",
        min: 0.0,
        max: 1.0,
        off_value: None,
        default: Some(0.5),
        unit: "normalized",
        description: "Internal space macro",
    },
    ParamSpec {
        name: "punch",
        min: 0.0,
        max: 1.0,
        off_value: None,
        default: Some(0.5),
        unit: "normalized",
        description: "Transient punch macro",
    },
    ParamSpec {
        name: "drive",
        min: 0.0,
        max: 1.0,
        off_value: None,
        default: Some(0.0),
        unit: "normalized",
        description: "Channel saturation drive (enables insert when > 0)",
    },
    ParamSpec {
        name: "cutoff",
        min: 20.0,
        max: 20_000.0,
        off_value: Some(0.0),
        default: Some(0.0),
        unit: "Hz",
        description: "Lowpass filter cutoff (0 disables filter insert)",
    },
    ParamSpec {
        name: "resonance",
        min: 0.0,
        max: 1.0,
        off_value: None,
        default: None,
        unit: "normalized",
        description: "Filter resonance (unset uses preset default)",
    },
    ParamSpec {
        name: "tune",
        min: -24.0,
        max: 24.0,
        off_value: None,
        default: Some(0.0),
        unit: "semitones",
        description: "Channel pitch offset",
    },
    ParamSpec {
        name: "tuneSemitones",
        min: -24.0,
        max: 24.0,
        off_value: None,
        default: Some(0.0),
        unit: "semitones",
        description: "Alias of tune",
    },
    ParamSpec {
        name: "attack",
        min: 0.0,
        max: 5.0,
        off_value: None,
        default: None,
        unit: "seconds",
        description: "Envelope attack time (0 uses preset default)",
    },
    ParamSpec {
        name: "decay",
        min: 0.0,
        max: 5.0,
        off_value: None,
        default: None,
        unit: "seconds",
        description: "Envelope decay time (0 uses preset default)",
    },
    ParamSpec {
        name: "sustain",
        min: 0.0,
        max: 1.0,
        off_value: None,
        default: None,
        unit: "normalized",
        description: "Envelope sustain level",
    },
    ParamSpec {
        name: "release",
        min: 0.0,
        max: 5.0,
        off_value: None,
        default: None,
        unit: "seconds",
        description: "Envelope release time (0 uses preset default)",
    },
    ParamSpec {
        name: "delay",
        min: 0.0,
        max: 2.0,
        off_value: None,
        default: Some(0.0),
        unit: "seconds",
        description: "Per-channel echo delay time (0 disables)",
    },
    ParamSpec {
        name: "delayFeedback",
        min: 0.0,
        max: 0.9,
        off_value: None,
        default: Some(0.35),
        unit: "normalized",
        description: "Per-channel echo feedback amount",
    },
    ParamSpec {
        name: "delayMix",
        min: 0.0,
        max: 1.0,
        off_value: None,
        default: Some(0.3),
        unit: "normalized",
        description: "Per-channel echo wet mix",
    },
];

fn normalize(raw: &str) -> String {
    raw.trim().to_ascii_lowercase().replace('-', "_")
}

fn stock_spec(name: &str) -> Option<&'static StockSpec> {
    STOCK.iter().find(|s| s.name == name)
}

fn resolve_base(norm: &str) -> Option<&'static StockSpec> {
    if matches!(norm, "va_pad" | "analog_pad") {
        return Some(&STOCK[7]);
    }
    let s = norm
        .strip_prefix("fm_")
        .or_else(|| norm.strip_prefix("va_"))
        .unwrap_or(norm);
    let idx = match s {
        "bell" => 0,
        "epiano" | "electric_piano" => 1,
        "warm_pad" | "pad" => 2,
        "metallic" => 3,
        "sub_bass" | "sub" => 4,
        "acid_bass" | "acid" => 5,
        "lead" => 6,
        "va_pad" | "analog_pad" => 7,
        "pluck" | "guitar" | "arp" | "harp" => 8,
        "pluck_bass" | "bass" => 9,
        "kick" | "drum" | "tom" => 10,
        "snare" => 11,
        "clap" => 12,
        "hat_closed" | "hat" | "noise" | "shaker" => 13,
        "hat_open" | "cymbal" => 14,
        "rim" | "perc" => 15,
        _ => return None,
    };
    Some(&STOCK[idx])
}

fn param_spec(name: &str) -> Option<&'static ParamSpec> {
    PARAMS.iter().find(|p| p.name == name)
}

fn validate_known_param(spec: &ParamSpec, val: &Value) -> Result<(), String> {
    let x = val
        .as_f64()
        .filter(|n| n.is_finite())
        .ok_or_else(|| format!("param \"{}\" must be a finite number", spec.name))?;
    let ok = match spec.off_value {
        Some(off) => x == off || (spec.min..=spec.max).contains(&x),
        None => (spec.min..=spec.max).contains(&x),
    };
    if !ok {
        return Err(match spec.off_value {
            Some(off) => format!(
                "param \"{}\" value {x} outside HMP2 range ({off} or {}..={})",
                spec.name, spec.min, spec.max
            ),
            None => format!(
                "param \"{}\" value {x} outside HMP2 range {}..={}",
                spec.name, spec.min, spec.max
            ),
        });
    }
    Ok(())
}

fn merge_params(base: &Map<String, Value>, overrides: &Map<String, Value>) -> Map<String, Value> {
    let mut out = base.clone();
    let has_tune = overrides.get("tune").is_some_and(|v| !v.is_null());
    let has_tune_semi = overrides.get("tuneSemitones").is_some_and(|v| !v.is_null());
    if has_tune && !has_tune_semi {
        out.remove("tuneSemitones");
    } else if has_tune_semi && !has_tune {
        out.remove("tune");
    }
    for (k, v) in overrides {
        out.insert(k.clone(), v.clone());
    }
    out
}

fn param_docs(overrides: &Map<String, Value>) -> Value {
    let mut out = Map::new();
    for spec in PARAMS {
        let default = overrides
            .get(spec.name)
            .cloned()
            .unwrap_or_else(|| spec.default.map_or(Value::Null, |v| json!(v)));
        let mut entry = Map::new();
        entry.insert("min".into(), json!(spec.min));
        entry.insert("max".into(), json!(spec.max));
        if let Some(off) = spec.off_value {
            entry.insert("offValue".into(), json!(off));
        }
        entry.insert("default".into(), default);
        entry.insert("unit".into(), json!(spec.unit));
        entry.insert("description".into(), json!(spec.description));
        out.insert(spec.name.into(), Value::Object(entry));
    }
    Value::Object(out)
}

fn parse_catalog() -> Catalog {
    let raw: Value = serde_json::from_str(include_str!("../presets.json"))
        .expect("presets.json must be valid JSON");
    let arr = raw.as_array().expect("presets.json must be a JSON array");
    let mut entries = Vec::with_capacity(arr.len());
    let mut by_name = BTreeMap::new();
    for (i, item) in arr.iter().enumerate() {
        let obj = item
            .as_object()
            .unwrap_or_else(|| panic!("presets.json[{i}] must be an object"));
        let name = obj
            .get("name")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| panic!("presets.json[{i}].name must be a non-empty string"));
        let norm = normalize(name);
        if resolve_base(&norm).is_some() {
            panic!("presets.json[{i}].name \"{name}\" collides with stock instrument or alias");
        }
        if by_name.contains_key(&norm) {
            panic!("presets.json[{i}].name \"{name}\" is a duplicate alias");
        }
        let base_raw = obj
            .get("base")
            .and_then(Value::as_str)
            .unwrap_or_else(|| panic!("presets.json[{i}].base must be a string"));
        let base = stock_spec(base_raw)
            .unwrap_or_else(|| panic!("presets.json[{i}].base \"{base_raw}\" must be a stock name"))
            .name;
        let description = obj
            .get("description")
            .and_then(Value::as_str)
            .unwrap_or_else(|| panic!("presets.json[{i}].description must be a string"));
        let params_obj = obj
            .get("params")
            .and_then(Value::as_object)
            .unwrap_or_else(|| panic!("presets.json[{i}].params must be an object"));
        for (k, v) in params_obj {
            let spec = param_spec(k)
                .unwrap_or_else(|| panic!("presets.json[{i}].params has unknown param \"{k}\""));
            if let Err(err) = validate_known_param(spec, v) {
                panic!("presets.json[{i}].params.{k}: {err}");
            }
        }
        by_name.insert(norm, entries.len());
        entries.push(PresetEntry {
            name: name.to_string(),
            base,
            description: description.to_string(),
            params: params_obj.clone(),
        });
    }
    assert_eq!(entries.len(), 96, "presets.json must contain 96 variants");
    Catalog { entries, by_name }
}

fn catalog() -> &'static Catalog {
    static CATALOG: OnceLock<Catalog> = OnceLock::new();
    CATALOG.get_or_init(parse_catalog)
}

fn acoustic() -> &'static BTreeMap<String, Value> {
    static BANK: OnceLock<BTreeMap<String, Value>> = OnceLock::new();
    BANK.get_or_init(|| {
        serde_json::from_str(include_str!("../acoustic/bank.json")).expect("acoustic bank manifest")
    })
}

fn lookup_builtin(norm: &str) -> Option<ResolvedInstrument> {
    if let Some(item) = acoustic().get(norm) {
        return Some(ResolvedInstrument {
            // The sampler removes the carrier events before packing.
            base: "bell",
            params: item["params"].as_object()?.clone(),
        });
    }
    if let Some(&idx) = catalog().by_name.get(norm) {
        let entry = &catalog().entries[idx];
        return Some(ResolvedInstrument {
            base: entry.base,
            params: entry.params.clone(),
        });
    }
    resolve_base(norm).map(|s| ResolvedInstrument {
        base: s.name,
        params: Map::new(),
    })
}

fn parse_user_defs(ir: &Value) -> Result<BTreeMap<String, ResolvedInstrument>, String> {
    let mut defs = BTreeMap::new();
    let Some(val) = ir.get("instruments") else {
        return Ok(defs);
    };
    if val.is_null() {
        return Ok(defs);
    }
    let arr = val
        .as_array()
        .ok_or_else(|| "instruments must be an array".to_string())?;
    for (i, item) in arr.iter().enumerate() {
        let obj = item
            .as_object()
            .ok_or_else(|| format!("instruments[{i}] must be an object"))?;
        let raw_name = obj
            .get("name")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| format!("instruments[{i}].name must be a non-empty string"))?;
        let norm_name = normalize(raw_name);
        if lookup_builtin(&norm_name).is_some() || defs.contains_key(&norm_name) {
            return Err(format!(
                "instruments[{i}].name \"{raw_name}\" duplicates an existing instrument alias"
            ));
        }
        let raw_base = obj
            .get("base")
            .and_then(Value::as_str)
            .filter(|s| !s.trim().is_empty())
            .ok_or_else(|| format!("instruments[{i}].base must be a non-empty string"))?;
        let norm_base = normalize(raw_base);
        let parent = lookup_builtin(&norm_base).ok_or_else(|| {
            if defs.contains_key(&norm_base) {
                format!(
                    "instruments[{i}].base \"{raw_base}\" must inherit a stock or catalog instrument"
                )
            } else {
                format!(
                    "instruments[{i}].base: unsupported preset/synth alias \"{norm_base}\""
                )
            }
        })?;
        let overrides = match obj.get("params") {
            None | Some(Value::Null) => Map::new(),
            Some(Value::Object(m)) => {
                for (k, v) in m {
                    let spec = param_spec(k).ok_or_else(|| {
                        format!("instruments[{i}].params has unknown param \"{k}\"")
                    })?;
                    validate_known_param(spec, v)
                        .map_err(|e| format!("instruments[{i}].params.{k}: {e}"))?;
                }
                m.clone()
            }
            Some(_) => return Err(format!("instruments[{i}].params must be an object")),
        };
        let params = merge_params(&parent.params, &overrides);
        defs.insert(
            norm_name,
            ResolvedInstrument {
                base: parent.base,
                params,
            },
        );
    }
    Ok(defs)
}

pub fn list() -> Value {
    let cat = catalog();
    let mut instruments = Vec::with_capacity(STOCK.len() + cat.entries.len());
    for s in STOCK {
        instruments.push(json!({
            "name": s.name,
            "base": s.name,
            "description": s.description,
        }));
    }
    for p in &cat.entries {
        instruments.push(json!({
            "name": p.name,
            "base": p.base,
            "description": p.description,
        }));
    }
    for (name, item) in acoustic() {
        instruments.push(json!({"name":name,"kind":"acoustic","description":item["description"]}));
    }
    json!({
        "count": instruments.len(),
        "instruments": instruments,
    })
}

pub fn describe(name: &str) -> Result<Value, String> {
    let norm = normalize(name);
    if let Some(item) = acoustic().get(&norm) {
        let s = &item["params"]["sampler"];
        return Ok(
            json!({"name":norm,"kind":"acoustic","description":item["description"],
            "recordings":s["zones"].as_array().unwrap().len(),"source":"VSCO 2 CE (CC0)",
            "parameters":{"tune":{"min":-24,"max":24,"unit":"semitones"},
            "sampleAttack":{"default":s["attack"],"min":0,"max":10,"unit":"seconds"},
            "sampleRelease":{"default":s["release"],"min":0,"max":10,"unit":"seconds"}}}),
        );
    }
    if let Some(&idx) = catalog().by_name.get(&norm) {
        let entry = &catalog().entries[idx];
        let base_id = stock_spec(entry.base).map(|s| s.id).unwrap_or(0);
        return Ok(json!({
            "name": entry.name,
            "base": entry.base,
            "baseId": base_id,
            "kind": "preset",
            "description": entry.description,
            "params": entry.params,
            "parameters": param_docs(&entry.params),
        }));
    }
    let Some(stock) = resolve_base(&norm) else {
        return Err(format!("unsupported preset/synth alias \"{norm}\""));
    };
    let empty = Map::new();
    Ok(json!({
        "name": stock.name,
        "base": stock.name,
        "baseId": stock.id,
        "kind": "stock",
        "description": stock.description,
        "aliases": stock.aliases,
        "params": {},
        "parameters": param_docs(&empty),
    }))
}

pub fn resolve(ir: &Value) -> Result<Value, String> {
    if !ir.is_object() {
        return Err("IR must be a JSON object".into());
    }
    let user_defs = parse_user_defs(ir)?;
    let mut out = ir.clone();
    let Some(channels) = out.get_mut("channels").and_then(Value::as_array_mut) else {
        return Ok(out);
    };
    for (i, ch) in channels.iter_mut().enumerate() {
        let obj = ch
            .as_object_mut()
            .ok_or_else(|| format!("channels[{i}] must be an object"))?;
        let raw_name = ["preset", "synth"]
            .iter()
            .find_map(|k| {
                obj.get(*k)
                    .and_then(Value::as_str)
                    .filter(|s| !s.trim().is_empty())
            })
            .unwrap_or("bell");
        let norm = normalize(raw_name);
        let resolved = user_defs
            .get(&norm)
            .map(|d| ResolvedInstrument {
                base: d.base,
                params: d.params.clone(),
            })
            .or_else(|| lookup_builtin(&norm))
            .ok_or_else(|| format!("unsupported preset/synth alias \"{norm}\""))?;
        let (explicit, had_params) = match obj.get("params") {
            None | Some(Value::Null) => (Map::new(), false),
            Some(Value::Object(m)) => {
                for (k, v) in m {
                    if !v.is_null() {
                        if let Some(spec) = param_spec(k) {
                            validate_known_param(spec, v)
                                .map_err(|e| format!("channels[{i}].params.{k}: {e}"))?;
                        }
                    }
                }
                (m.clone(), true)
            }
            Some(_) => return Err(format!("channels[{i}].params must be an object")),
        };
        let mut merged = merge_params(&resolved.params, &explicit);
        if resolved.params.contains_key("sampler") {
            if explicit.contains_key("sampler") {
                return Err("Use either an acoustic preset or a custom sampler".into());
            }
            for (key, field) in [("sampleAttack", "attack"), ("sampleRelease", "release")] {
                if let Some(v) = merged.remove(key) {
                    merged.get_mut("sampler").unwrap()[field] = v;
                }
            }
        }
        if !merged.is_empty() || had_params {
            obj.insert("params".into(), Value::Object(merged));
        }
        obj.insert("preset".into(), Value::String(resolved.base.to_string()));
        if obj.contains_key("synth") {
            obj.insert("synth".into(), Value::String(resolved.base.to_string()));
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn catalog_renders_distinct_finite_audio() {
        let mut seen = std::collections::HashSet::new();
        let mut ir = json!({
            "irVersion":1,"meta":{"title":"probe","tempo":120,"bars":1,"durationSec":2.0},
            "channels":[{"id":"probe","gainDb":-9}],
            "patterns":{"p":{"bars":1,"notes":[{"ch":"probe","beat":0,"dur":1,"midi":48,"freq":0,"vel":0.8}]}},
            "playlist":[{"pattern":"p","bar":0,"repeat":1}]
        });
        for item in list()["instruments"].as_array().unwrap() {
            let name = &item["name"];
            ir["channels"][0]["preset"] = name.clone();
            let audio = crate::engine::render_project(&ir, -1).unwrap();
            assert!(
                audio.peak > 0.0001 && audio.pcm.iter().all(|v| v.is_finite()),
                "{name}"
            );
            let samples: Vec<_> = audio
                .pcm
                .iter()
                .step_by(101)
                .map(|s| (s * 32767.).round() as i16)
                .collect();
            assert!(seen.insert(samples), "duplicate output: {name}");
        }
    }

    fn first_variant() -> (String, String) {
        let cat = catalog();
        let p = &cat.entries[0];
        (p.name.clone(), p.base.to_string())
    }

    #[test]
    fn list_contains_16_stock_and_96_variants() {
        let v = list();
        let arr = v["instruments"].as_array().unwrap();
        assert_eq!(v["count"].as_u64(), Some(119));
        assert_eq!(arr.len(), 119);
        let expected_stock = [
            "bell",
            "epiano",
            "warm_pad",
            "metallic",
            "sub_bass",
            "acid_bass",
            "lead",
            "va_pad",
            "pluck",
            "pluck_bass",
            "kick",
            "snare",
            "clap",
            "hat_closed",
            "hat_open",
            "rim",
        ];
        for (i, name) in expected_stock.iter().enumerate() {
            assert_eq!(arr[i]["name"].as_str(), Some(*name));
            assert_eq!(arr[i]["base"].as_str(), Some(*name));
            assert!(
                arr[i]["description"]
                    .as_str()
                    .is_some_and(|s| !s.is_empty())
            );
        }
        for item in &arr[16..112] {
            let base = item["base"].as_str().unwrap();
            assert!(expected_stock.contains(&base));
            assert!(item["name"].as_str().is_some_and(|s| !s.is_empty()));
            assert!(item["description"].as_str().is_some());
        }
    }

    #[test]
    fn describe_preserves_aliases_fixes_va_pad_and_reports_ranges() {
        let va = describe("va_pad").unwrap();
        assert_eq!(va["base"], "va_pad");
        assert_eq!(va["baseId"], 7);
        assert_eq!(describe("VA-Pad").unwrap()["baseId"], 7);
        assert_eq!(describe("analog_pad").unwrap()["baseId"], 7);
        assert_eq!(describe("pad").unwrap()["baseId"], 2);
        assert_eq!(describe("fm_warm_pad").unwrap()["baseId"], 2);
        assert_eq!(describe("fm_lead").unwrap()["baseId"], 6);
        assert_eq!(describe("electric_piano").unwrap()["baseId"], 1);
        assert_eq!(describe("hat").unwrap()["baseId"], 13);
        assert_eq!(describe("perc").unwrap()["baseId"], 15);
        assert_eq!(describe("guitar").unwrap()["baseId"], 8);

        let params = va["parameters"].as_object().unwrap();
        for key in [
            "brightness",
            "space",
            "punch",
            "drive",
            "cutoff",
            "resonance",
            "tune",
            "tuneSemitones",
            "attack",
            "decay",
            "sustain",
            "release",
            "delay",
            "delayFeedback",
            "delayMix",
        ] {
            assert!(params.contains_key(key), "missing parameter doc {key}");
        }
        assert_eq!(params["delay"]["max"], 2.0);
        assert_eq!(params["delayFeedback"]["max"], 0.9);

        let (vname, vbase) = first_variant();
        let vd = describe(&vname).unwrap();
        assert_eq!(vd["base"], vbase);
        assert_eq!(vd["kind"], "preset");

        let err = describe("no_such_instrument").unwrap_err();
        assert!(err.contains("unsupported preset/synth alias"));
    }

    #[test]
    fn resolve_merges_catalog_and_user_defs_with_overrides() {
        let (vname, vbase) = first_variant();
        let ir = json!({
            "irVersion": 1,
            "meta": {"title": "t", "tempo": 120, "bars": 1, "durationSec": 2.0},
            "instruments": [
                {"name": "custom_from_stock", "base": "va_pad", "params": {"brightness": 0.25, "attack": 0.4, "delay": 0.25, "delayFeedback": 0.5, "delayMix": 0.3}},
                {"name": "custom_from_cat", "base": vname, "params": {"tuneSemitones": -12, "release": 0.8}}
            ],
            "channels": [
                {"id": "c1", "preset": "custom_from_stock", "params": {"brightness": 0.9, "unknownFlag": 123}},
                {"id": "c2", "synth": "custom_from_cat", "params": {"tune": 5}},
                {"id": "c3", "preset": vname}
            ]
        });
        let out = resolve(&ir).unwrap();
        assert_eq!(ir["channels"][0]["preset"], "custom_from_stock");
        assert_eq!(out["channels"][0]["preset"], "va_pad");
        assert_eq!(out["channels"][0]["params"]["brightness"], 0.9);
        assert_eq!(out["channels"][0]["params"]["attack"], 0.4);
        assert_eq!(out["channels"][0]["params"]["delay"], 0.25);
        assert_eq!(out["channels"][0]["params"]["unknownFlag"], 123);

        assert_eq!(out["channels"][1]["preset"], vbase);
        assert_eq!(out["channels"][1]["synth"], vbase);
        assert_eq!(out["channels"][1]["params"]["tune"], 5);
        assert!(out["channels"][1]["params"].get("tuneSemitones").is_none());
        assert_eq!(out["channels"][1]["params"]["release"], 0.8);

        assert_eq!(out["channels"][2]["preset"], vbase);
    }

    #[test]
    fn resolve_enforces_user_def_and_range_rules() {
        let (vname, _) = first_variant();

        // Duplicate user alias.
        let dup = json!({
            "instruments": [
                {"name": "my_a", "base": "bell", "params": {}},
                {"name": "MY-A", "base": "lead", "params": {}}
            ],
            "channels": []
        });
        assert!(resolve(&dup).is_err());

        // Collides with stock alias.
        let stock_col = json!({
            "instruments": [{"name": "hat", "base": "bell"}],
            "channels": []
        });
        assert!(resolve(&stock_col).is_err());

        // Collides with catalog variant.
        let cat_col = json!({
            "instruments": [{"name": vname, "base": "bell"}],
            "channels": []
        });
        assert!(resolve(&cat_col).is_err());

        // Disallow chaining user -> user inheritance.
        let chain = json!({
            "instruments": [
                {"name": "u1", "base": "bell"},
                {"name": "u2", "base": "u1"}
            ],
            "channels": []
        });
        assert!(resolve(&chain).is_err());

        // Unknown user definition param rejects.
        let bad_user_param = json!({
            "instruments": [{"name": "u1", "base": "bell", "params": {"mystery": 1.0}}],
            "channels": []
        });
        assert!(resolve(&bad_user_param).is_err());

        // Unknown channel param passes.
        let ok_ch = json!({
            "channels": [{"id": "a", "preset": "bell", "params": {"mystery": 1.0, "cutoff": 0.0}}]
        });
        assert!(resolve(&ok_ch).is_ok());

        // Out-of-range numeric params reject on channels.
        for bad in [
            json!({"attack": -0.1}),
            json!({"decay": 11.0}),
            json!({"sustain": 1.2}),
            json!({"release": -1.0}),
            json!({"delay": 2.1}),
            json!({"delayFeedback": 0.91}),
            json!({"delayMix": 1.1}),
            json!({"cutoff": 10.0}),
            json!({"cutoff": 20001.0}),
            json!({"resonance": -0.1}),
            json!({"brightness": 1.5}),
            json!({"tune": 25.0}),
            json!({"tuneSemitones": -25.0}),
            json!({"attack": "fast"}),
        ] {
            let ir = json!({"channels": [{"id": "a", "preset": "bell", "params": bad}]});
            assert!(resolve(&ir).is_err(), "expected error for {bad}");
        }

        // Unknown preset error stays compatible with render_plan.rs.
        let unknown = json!({"channels": [{"id": "a", "preset": "missing_voice"}]});
        let err = resolve(&unknown).unwrap_err();
        assert!(err.contains("unsupported preset/synth alias"));
    }
}

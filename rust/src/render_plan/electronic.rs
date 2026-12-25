use super::*;

fn value(p: &Value, key: &str, lo: f64, hi: f64) -> Result<f64, String> {
    p[key]
        .as_f64()
        .filter(|v| (lo..=hi).contains(v))
        .ok_or_else(|| format!("{key} must be {lo}..{hi}"))
}
fn keys(p: &Value, known: &[&str]) -> Result<(), String> {
    for k in p.as_object().ok_or("expected modulation object")?.keys() {
        if !known.contains(&k.as_str()) {
            return Err(format!("unknown modulation key {k}"));
        }
    }
    Ok(())
}
// Channel record extension: +52 one-based key, +54 depth Q16, +56 release coefficient,
// +60 autopan millihertz, +62 excursion Q16. Filter mode uses flags 4..5.
pub(super) fn apply(ir: &Value, bytes: &mut [u8]) -> Result<(), String> {
    let channels = ir["channels"].as_array().ok_or("missing channels")?;
    for (i, c) in channels.iter().enumerate() {
        let p = &c["params"];
        let off = 32 + 64 * i;
        if let Some(mode) = p.get("filterMode") {
            bytes[off + 2] |= match mode.as_str() {
                Some("lowpass") => 4,
                Some("highpass") => 20,
                Some("bandpass") => 36,
                _ => return Err("invalid filterMode".into()),
            };
        }
        if let Some(sc) = p.get("sidechain") {
            keys(sc, &["source", "depth", "release"])?;
            let id = sc["source"].as_str().ok_or("missing sidechain source")?;
            let key = channels
                .iter()
                .position(|v| v["id"] == id)
                .ok_or("unknown sidechain source")?;
            if key == i {
                return Err("self sidechain".into());
            }
            let depth = value(sc, "depth", 0., 1.)?;
            let release = value(sc, "release", 0.005, 5.)?;
            bytes[off + 2] |= 64;
            put_u16(bytes, off + 52, key as u16 + 1);
            put_u16(bytes, off + 54, (depth * 65535.).round() as u16);
            put_f32(
                bytes,
                off + 56,
                (1. - (-1. / (release * SAMPLE_RATE)).exp()) as f32,
            );
        }
        if let Some(ap) = p.get("autoPan") {
            keys(ap, &["rateHz", "depth"])?;
            bytes[off + 2] |= 128;
            put_u16(
                bytes,
                off + 60,
                (value(ap, "rateHz", 0.01, 20.)? * 1000.).round() as u16,
            );
            put_u16(
                bytes,
                off + 62,
                (value(ap, "depth", 0., 1.)? * 65535.).round() as u16,
            );
        }
    }
    Ok(())
}

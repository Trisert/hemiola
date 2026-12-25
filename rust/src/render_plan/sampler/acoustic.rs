use super::*;
use serde_json::json;
use std::io::Read;
unsafe extern "C" {
    fn hem_sfz(text: *const u8, len: usize, out: *mut u8, cap: usize) -> u32;
    fn hem_convolve(
        input: *const f32,
        n: usize,
        ir: *const f32,
        m: usize,
        out: *mut f32,
        len: usize,
    ) -> u32;
    fn blood_last_trap_code() -> i32;
}
fn parse(text: &str, parent: &Path) -> Result<Vec<Value>, String> {
    if text.len() > 262144 || text.contains("#include") || text.contains('\0') {
        return Err("expected self-contained SFZ up to 256 KiB".into());
    }
    let mut buf = vec![0u8; MAX_ZONES * 4140 + 4];
    // Borrowed slices remain live for the duration of the synchronous Blood call.
    let (size, trap) = unsafe {
        let n = hem_sfz(text.as_ptr(), text.len(), buf.as_mut_ptr(), buf.len());
        (n as usize, blood_last_trap_code())
    };
    if trap != 0 || size < 4 || size > buf.len() {
        return Err("SFZ parse failed".into());
    }
    let mut data = &buf[..size];
    let mut word = [0u8; 4];
    data.read_exact(&mut word).map_err(|_| "missing count")?;
    let count = u32::from_le_bytes(word) as usize;
    if !(1..=MAX_ZONES).contains(&count) {
        return Err("SFZ requires 1..96 regions".into());
    }
    let mut result = vec![];
    for _ in 0..count {
        let mut fields = [0u32; 9];
        for f in &mut fields {
            data.read_exact(&mut word).map_err(|_| "short SFZ record")?;
            *f = u32::from_le_bytes(word);
        }
        let [root, low, high, lo, hi, len, pos, volume, n] = fields;
        let path = std::str::from_utf8(data.get(..n as usize).ok_or("short path")?)
            .map_err(|_| "invalid sample path")?;
        data = &data[n as usize..];
        if !path.to_ascii_lowercase().ends_with(".wav")
            || !Path::new(path)
                .components()
                .all(|c| matches!(c, std::path::Component::Normal(_)))
        {
            return Err("SFZ requires relative WAV samples".into());
        }
        if hi > 127 || lo > hi || len == 0 || pos == 0 || pos > len || len > 96 {
            return Err("invalid SFZ region".into());
        }
        let z = json!({"file":parent.join(path),"low":low,"high":high,"root":root,"minVelocity":lo as f64/127.,"maxVelocity":hi as f64/127.,"volumeDb":f32::from_bits(volume),"roundRobin":if len>1{len}else{0}});
        result.push((pos, z));
    }
    result.sort_by_key(|x| x.0);
    Ok(result.into_iter().map(|(_, z)| z).collect())
}
pub(super) fn expand(root: &Path, v: &Value) -> Result<Value, String> {
    let mut opts = v.as_object().ok_or("invalid SFZ")?.clone();
    let file = opts.remove("sfz").ok_or("missing sfz")?;
    let name = file.as_str().ok_or("sfz must be a path")?;
    if opts.contains_key("zones")
        || !name.to_ascii_lowercase().ends_with(".sfz")
        || !Path::new(name)
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)))
    {
        return Err("expected relative SFZ without zones".into());
    }
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let p = root.join(name).canonicalize().map_err(|e| e.to_string())?;
    if !p.starts_with(root) || !p.is_file() {
        return Err("outside sample library".into());
    }
    let mut text = String::new();
    std::fs::File::open(p)
        .and_then(|f| f.take(262145).read_to_string(&mut text))
        .map_err(|e| e.to_string())?;
    let zones = parse(&text, Path::new(name).parent().ok_or("invalid path")?)?;
    opts.insert("zones".into(), Value::Array(zones));
    Ok(Value::Object(opts))
}
pub(super) fn wet(pcm: &mut [f32], ir: &[f32], mix: f32) -> Result<(), String> {
    if ir.is_empty()
        || ir.len() > 96000
        || pcm.len().saturating_mul(ir.len().div_ceil(1024)) > 400_000_000
    {
        return Err("convolution budget exceeded (max 2s IR)".into());
    }
    let mut out = vec![0f32; pcm.len()];
    // Disjoint output allocation and exact slice lengths, no retained pointers.
    let (rc, trap) = unsafe {
        let rc = hem_convolve(
            pcm.as_ptr(),
            pcm.len(),
            ir.as_ptr(),
            ir.len(),
            out.as_mut_ptr(),
            out.len(),
        );
        (rc, blood_last_trap_code())
    };
    if rc != 0 || trap != 0 {
        return Err(format!("Blood convolution error {rc}/{trap}"));
    }
    for (x, y) in pcm.iter_mut().zip(out) {
        *x += mix * (y - *x);
    }
    Ok(())
}
pub(super) fn impulse(root: &Path, v: &Value) -> Result<(reuse::Sample, f32), String> {
    let m = v.as_object().ok_or("convolution must be an object")?;
    check_keys(m, &["ir", "mix"], "convolution")?;
    let mix = opt_f64(m, "mix", 0.2, 0., 1., "convolution")?;
    let ir = wav::load(
        root,
        v["ir"]
            .as_str()
            .ok_or("convolution.ir must be a WAV path")?,
    )?;
    if ir.0 != 48000 {
        return Err("IR must be 48 kHz".into());
    }
    Ok((ir, mix as f32))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn region() {
        let a = parse(
            "<group> lovel=32 hivel=100\n<region> key=65 volume=-6 sample=violin.wav\n",
            Path::new("kit"),
        )
        .unwrap();
        assert_eq!(a[0]["root"], 65);
        assert_eq!(a[0]["file"], "kit/violin.wav");
        assert_eq!(a[0]["volumeDb"], -6.0);
        assert!(parse("<region> sample=../escape.wav", Path::new("")).is_err());
    }
    #[test]
    fn impulse() {
        let mut x = vec![0.; 2051];
        x[1023] = 1.;
        x[2050] = 1.;
        wet(&mut x, &[1., 0.5], 1.).unwrap();
        for (i, y) in x.iter().enumerate() {
            let target = match i {
                1023 | 2050 => 1.,
                1024 => 0.5,
                _ => 0.,
            };
            assert!((y - target).abs() < 0.0001, "{i}: {y}")
        }
    }
}

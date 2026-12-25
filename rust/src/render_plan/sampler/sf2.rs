use super::*;
use rustysynth::{SoundFont, Synthesizer, SynthesizerSettings};
use std::{io::Read, sync::Arc};
const LIMIT: usize = 256 * 1024 * 1024;
fn chunks(mut b: &[u8], level: u8) -> Result<(), String> {
    while !b.is_empty() {
        if b.len() < 8 {
            return Err("short RIFF chunk".into());
        }
        let n = u32::from_le_bytes(b[4..8].try_into().unwrap()) as usize;
        let data = b.get(8..8 + n).ok_or("invalid RIFF size")?;
        if &b[..4] == b"LIST" {
            if level != 0 || n < 4 {
                return Err("invalid SF2 list".into());
            }
            chunks(&data[4..], 1)?;
        } else if !matches!(&b[..4], b"smpl" | b"sm24") && n > 4194304 {
            return Err("oversized metadata".into());
        }
        b = b.get(8 + n + (n % 2)..).ok_or("missing RIFF padding")?;
    }
    Ok(())
}
fn load(root: &Path, file: &str, remaining: &mut usize) -> Result<Vec<u8>, String> {
    if !file.to_ascii_lowercase().ends_with(".sf2")
        || !Path::new(file)
            .components()
            .all(|c| matches!(c, std::path::Component::Normal(_)))
    {
        return Err("expected relative SF2 path".into());
    }
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    let p = root.join(file).canonicalize().map_err(|e| e.to_string())?;
    if !p.starts_with(root) || !p.is_file() {
        return Err("outside sample library".into());
    }
    let mut b = Vec::new();
    std::fs::File::open(p)
        .and_then(|f| f.take(*remaining as u64 + 1).read_to_end(&mut b))
        .map_err(|e| e.to_string())?;
    *remaining = remaining
        .checked_sub(b.len())
        .ok_or("SF2 project exceeds 256 MiB")?;
    if b.len() < 12
        || &b[..4] != b"RIFF"
        || &b[8..12] != b"sfbk"
        || u32::from_le_bytes(b[4..8].try_into().unwrap()) as usize != b.len() - 8
    {
        return Err("invalid SoundFont header".into());
    }
    chunks(&b[12..], 0)?;
    Ok(b)
}
fn decode(b: Vec<u8>) -> Result<Arc<SoundFont>, String> {
    std::panic::catch_unwind(|| SoundFont::new(&mut b.as_slice()))
        .map_err(|_| "invalid SF2")?
        .map(Arc::new)
        .map_err(|e| e.to_string())
}
pub(crate) fn list(file: &str) -> Result<Value, String> {
    let root = crate::render_plan::sample_root().ok_or("missing sample library")?;
    let mut remaining = LIMIT;
    let font = decode(load(&root, file, &mut remaining)?)?;
    let presets:Vec<_>=font.get_presets().iter().map(|p|serde_json::json!({"bank":p.get_bank_number(),"program":p.get_patch_number(),"name":p.get_name()})).collect();
    Ok(serde_json::json!({"file":file,"count":presets.len(),"presets":presets}))
}
pub(super) struct Library {
    fonts: HashMap<String, Arc<SoundFont>>,
    files: HashMap<String, (blake3::Hash, Vec<u8>)>,
    remaining: usize,
}
impl Library {
    pub fn new() -> Self {
        Self {
            fonts: HashMap::new(),
            files: HashMap::new(),
            remaining: LIMIT,
        }
    }
    pub fn fingerprint(&mut self, root: &Path, v: &Value) -> Result<blake3::Hash, String> {
        let file = v["sf2"].as_str().ok_or("missing SF2 file")?;
        if !self.files.contains_key(file) {
            let data = load(root, file, &mut self.remaining)?;
            self.files.insert(file.into(), (blake3::hash(&data), data));
        }
        Ok(self.files[file].0)
    }
    pub fn render(
        &mut self,
        _root: &Path,
        v: &Value,
        plan: &RenderPlan,
        i: usize,
    ) -> Result<Vec<f32>, String> {
        let m = v.as_object().ok_or("expected SF2 parameters")?;
        check_keys(m, &["sf2", "bank", "program", "gain"], "sampler")?;
        let file = v["sf2"].as_str().ok_or("missing SF2 file")?;
        let bank = opt_u64(m, "bank", 0, 0, 128, "sampler")? as i32;
        let program = opt_u64(m, "program", 0, 0, 127, "sampler")? as i32;
        let gain = opt_f64(m, "gain", 1., 0., 8., "sampler")? as f32;
        if !self.fonts.contains_key(file) {
            self.fonts.insert(
                file.into(),
                decode(std::mem::take(
                    &mut self.files.get_mut(file).ok_or("missing SF2 bytes")?.1,
                ))?,
            );
        }
        let f = &self.fonts[file];
        if !f
            .get_presets()
            .iter()
            .any(|p| p.get_bank_number() == bank && p.get_patch_number() == program)
        {
            return Err(format!("unknown SF2 preset {bank}:{program}"));
        }
        let mut settings = SynthesizerSettings::new(48000);
        settings.enable_reverb_and_chorus = false;
        settings.block_size = 16;
        let mut events = vec![];
        let frames = plan.frames as usize;
        for e in plan
            .events
            .iter()
            .filter(|e| e.channel as usize == i && e.gain > 0.)
        {
            let key = (69. + 12. * (e.freq as f64 / 440.).log2() + plan.channels[i].tune as f64)
                .round() as i32;
            if !(0..=127).contains(&key) {
                return Err("note outside SF2 MIDI range".into());
            }
            let start = e.frame as usize;
            if start >= frames {
                continue;
            }
            events.push((
                start,
                true,
                key,
                (127. * e.gain).round().clamp(1., 127.) as i32,
            ));
            events.push((
                (start + e.length.max(1) as usize).min(frames),
                false,
                key,
                0,
            ));
        }
        events.sort_unstable();
        std::panic::catch_unwind(move || {
            let mut s = Synthesizer::new(f, &settings).map_err(|e| e.to_string())?;
            let ch = if bank == 128 { 9 } else { 0 };
            s.process_midi_message(ch, 0xb0, 0, bank % 128);
            s.process_midi_message(ch, 0xc0, program, 0);
            s.set_master_volume(gain);
            let mut left = vec![0.; frames];
            let mut right = left.clone();
            let mut pos = 0;
            let mut held = [0u32; 128];
            for (t, on, k, vel) in events {
                if t > pos {
                    s.render(&mut left[pos..t], &mut right[pos..t]);
                    pos = t;
                }
                let count = &mut held[k as usize];
                if on {
                    *count += 1;
                    s.note_on(ch, k, vel)
                } else {
                    *count -= 1;
                    if *count == 0 {
                        s.note_off(ch, k)
                    }
                }
            }
            if pos < frames {
                s.render(&mut left[pos..], &mut right[pos..]);
            }
            for (l, r) in left.iter_mut().zip(right) {
                *l = (*l + r) * 0.5;
            }
            Ok(left)
        })
        .map_err(|_| "SF2 playback failed")?
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bounds() {
        assert!(chunks(b"smpl\xff\xff\xff\xff", 0).is_err());
        assert!(chunks(b"LIST\x00\x00\x00\x00", 0).is_err());
        assert!(load(Path::new("."), "../x.sf2", &mut 100).is_err());
    }
}

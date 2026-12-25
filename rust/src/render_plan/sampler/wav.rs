use std::fs;
use std::io::Read;
use std::path::{Component, Path};

const MAX_BYTES: usize = 16 * 1024 * 1024;
fn u16_le(b: &[u8], i: usize) -> u16 {
    u16::from_le_bytes([b[i], b[i + 1]])
}
fn u32_le(b: &[u8], i: usize) -> u32 {
    u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]])
}

pub(super) fn load(root: &Path, name: &str) -> Result<super::reuse::Sample, String> {
    let rel = Path::new(name);
    if name.is_empty()
        || !matches!(rel.extension().and_then(|e| e.to_str()), Some(e) if e.eq_ignore_ascii_case("wav"))
    {
        return Err("expected relative .wav path".into());
    }
    let root = fs::canonicalize(root).map_err(|e| e.to_string())?;
    let (mut cur, mut meta) = (root.clone(), None);
    for c in rel.components() {
        let Component::Normal(s) = c else {
            return Err("invalid path component".into());
        };
        cur.push(s);
        let m = fs::symlink_metadata(&cur).map_err(|e| e.to_string())?;
        if m.file_type().is_symlink() {
            return Err("symlink rejected".into());
        }
        meta = Some(m);
    }
    let meta = meta
        .filter(|m| m.file_type().is_file())
        .ok_or("not a regular file")?;
    let canon = fs::canonicalize(&cur).map_err(|e| e.to_string())?;
    if !canon.starts_with(&root) {
        return Err("path escapes root".into());
    }
    if meta.len() > MAX_BYTES as u64 {
        return Err("wav exceeds 16MiB".into());
    }
    let file = fs::File::open(&canon).map_err(|e| e.to_string())?;
    if !file.metadata().map_err(|e| e.to_string())?.is_file() {
        return Err("not a regular file".into());
    }
    let mut buf = Vec::new();
    file.take(MAX_BYTES as u64 + 1)
        .read_to_end(&mut buf)
        .map_err(|e| e.to_string())?;
    if buf.len() > MAX_BYTES {
        return Err("wav exceeds 16MiB".into());
    }
    super::reuse::sample(&buf, false, || decode(&buf))
}

fn decode(b: &[u8]) -> Result<(u32, Vec<f32>), String> {
    if b.len() > MAX_BYTES || b.len() < 12 || &b[0..4] != b"RIFF" || &b[8..12] != b"WAVE" {
        return Err("invalid riff header".into());
    }
    let riff_len = u32_le(b, 4) as usize;
    let end = 8usize.checked_add(riff_len).ok_or("riff overflow")?;
    if riff_len < 4 || end > b.len() {
        return Err("bad riff length".into());
    }
    let (mut pos, mut fmt, mut data) = (12usize, None, None);
    while pos < end {
        let hdr_end = pos.checked_add(8).ok_or("chunk overflow")?;
        if hdr_end > end {
            return Err("truncated chunk header".into());
        }
        let sz = u32_le(b, pos + 4) as usize;
        let d_end = hdr_end.checked_add(sz).ok_or("chunk overflow")?;
        let next = d_end.checked_add(sz & 1).ok_or("pad overflow")?;
        if next > end {
            return Err("chunk exceeds riff".into());
        }
        let p = &b[hdr_end..d_end];
        match &b[pos..pos + 4] {
            b"fmt " => {
                if fmt.is_some() || sz < 16 {
                    return Err("invalid fmt chunk".into());
                }
                let (tag, ch, rate, br, align, bits) = (
                    u16_le(p, 0),
                    u16_le(p, 2),
                    u32_le(p, 4),
                    u32_le(p, 8),
                    u16_le(p, 12),
                    u16_le(p, 14),
                );
                let exp_align = ch.checked_mul(2).ok_or("align overflow")?;
                let exp_br = rate.checked_mul(exp_align as u32).ok_or("rate overflow")?;
                if tag != 1
                    || !(ch == 1 || ch == 2)
                    || bits != 16
                    || !(8_000..=192_000).contains(&rate)
                    || align != exp_align
                    || br != exp_br
                {
                    return Err("unsupported pcm format".into());
                }
                fmt = Some((ch, rate));
            }
            b"data" => {
                if data.is_some() {
                    return Err("duplicate data chunk".into());
                }
                data = Some(p);
            }
            _ => {}
        }
        pos = next;
    }
    let (ch, rate) = fmt.ok_or("missing fmt chunk")?;
    let data = data.ok_or("missing data chunk")?;
    let stride = ch as usize * 2;
    if data.len() % stride != 0 {
        return Err("unaligned pcm data".into());
    }
    let out = data
        .chunks_exact(stride)
        .map(|f| {
            let l = i16::from_le_bytes([f[0], f[1]]) as f32;
            if ch == 2 {
                (l + i16::from_le_bytes([f[2], f[3]]) as f32) / 65536.0
            } else {
                l / 32768.0
            }
        })
        .collect();
    Ok((rate, out))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn chunk(id: &[u8; 4], body: &[u8], pad: bool) -> Vec<u8> {
        let mut v = id.to_vec();
        v.extend_from_slice(&(body.len() as u32).to_le_bytes());
        v.extend_from_slice(body);
        if pad && body.len() & 1 == 1 {
            v.push(0);
        }
        v
    }
    fn wav(ch: u16, rate: u32, samples: &[i16], extra: &[u8]) -> Vec<u8> {
        let align = ch * 2;
        let mut fmt = Vec::with_capacity(16);
        fmt.extend_from_slice(&1u16.to_le_bytes());
        fmt.extend_from_slice(&ch.to_le_bytes());
        fmt.extend_from_slice(&rate.to_le_bytes());
        fmt.extend_from_slice(&(rate * align as u32).to_le_bytes());
        fmt.extend_from_slice(&align.to_le_bytes());
        fmt.extend_from_slice(&16u16.to_le_bytes());
        let pcm: Vec<u8> = samples.iter().flat_map(|s| s.to_le_bytes()).collect();
        let mut body = b"WAVE".to_vec();
        body.extend_from_slice(&chunk(b"fmt ", &fmt, true));
        body.extend_from_slice(extra);
        body.extend_from_slice(&chunk(b"data", &pcm, true));
        let mut out = b"RIFF".to_vec();
        out.extend_from_slice(&(body.len() as u32).to_le_bytes());
        out.extend_from_slice(&body);
        out
    }
    #[test]
    fn decodes_mono_stereo_and_padding() {
        assert_eq!(
            decode(&wav(
                1,
                16_000,
                &[0, 16_384, -32_768],
                &chunk(b"JUNK", b"abc", true)
            ))
            .unwrap(),
            (16_000, vec![0.0, 0.5, -1.0])
        );
        assert_eq!(
            decode(&wav(2, 48_000, &[16_384, -16_384, -32_768, -32_768], &[])).unwrap(),
            (48_000, vec![0.0, -1.0])
        );
    }
    #[test]
    fn rejects_malformed_wav() {
        assert!(decode(&wav(1, 8_000, &[0], &chunk(b"JUNK", b"a", false))).is_err());
        assert!(decode(&wav(1, 7_999, &[0], &[])).is_err());
        assert!(decode(&wav(1, 192_001, &[0], &[])).is_err());
        let mut t = wav(1, 8_000, &[0, 1], &[]);
        t.pop();
        assert!(decode(&t).is_err());
        let mut a = wav(1, 8_000, &[0], &[]);
        a[32] = 4;
        assert!(decode(&a).is_err());
        let mut u = wav(1, 8_000, &[0], &[]);
        u[40] = 3;
        u.extend_from_slice(&[0, 0]);
        let rl = (u.len() - 8) as u32;
        u[4..8].copy_from_slice(&rl.to_le_bytes());
        assert!(decode(&u).is_err());
    }
    #[test]
    fn rejects_bad_paths_and_loads_valid() {
        let dir = std::env::temp_dir().join(format!("wav_test_{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("ok.wav"), wav(1, 8_000, &[16_384], &[])).unwrap();
        let (sr, pcm, _) = load(&dir, "ok.wav").unwrap();
        assert_eq!((sr, pcm.as_slice()), (8_000, &[0.5][..]));
        for p in ["", "ok.txt", "../ok.wav", "/ok.wav", "./ok.wav"] {
            assert!(load(&dir, p).is_err());
        }
        fs::create_dir(dir.join("d.wav")).unwrap();
        assert!(load(&dir, "d.wav").is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(dir.join("ok.wav"), dir.join("l.wav")).unwrap();
            assert!(load(&dir, "l.wav").is_err());
        }
        let _ = fs::remove_dir_all(&dir);
    }
}

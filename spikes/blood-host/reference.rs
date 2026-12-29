// Test oracle only. Build against the pinned Hemiola library.
use hemiola::{engine, song};
use std::{env, fs};
fn main() {
    let src = fs::read_to_string(env::args().nth(1).unwrap()).unwrap();
    let (_, Some((ir, packed))) = song::compile_for_render(&src).unwrap() else {
        panic!("v2 script required");
    };
    let audio = engine::render_packed(&packed, -1).unwrap();
    assert_eq!(audio.channels, 2);
    assert!(audio.pcm.chunks_exact(2).any(|p| p[0] != p[1]));
    let mut hash = blake3::Hasher::new();
    for sample in audio.pcm {
        assert!(sample.is_finite());
        hash.update(&sample.to_le_bytes());
    }
    println!(
        "{}",
        serde_json::json!({
            "ir": ir, "frames": audio.frames, "pcm": hash.finalize().to_string(),
            "packed": blake3::hash(&packed).to_string(), "flags": packed[6]
        })
    );
}

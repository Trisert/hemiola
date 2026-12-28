use hemiola::{engine, song};
use serde_json::json;
use std::{fs, path::Path};

fn main() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/issue-40");
    let mut cases: Vec<_> = fs::read_dir(root.join("fixtures"))
        .unwrap()
        .map(|e| e.unwrap().path())
        .collect();
    cases.sort();
    assert!(cases.len() >= 7);
    for path in cases {
        let name = path.file_stem().unwrap().to_str().unwrap();
        let src = fs::read_to_string(&path).unwrap();
        let run = || {
            let song = song::compile_song(&src).unwrap_or_else(|e| panic!("{name}: {e}"));
            let audio = engine::render_song(&song).unwrap();
            let packed = engine::pack_events(&song, audio.sr).unwrap();
            let mut hash = blake3::Hasher::new();
            for sample in &audio.pcm {
                assert!(sample.is_finite());
                hash.update(&sample.to_le_bytes());
            }
            let silent = name == "06-silence";
            assert_eq!(packed.is_empty(), silent, "{name}");
            assert_eq!(audio.pcm.iter().all(|&x| x == 0.), silent, "{name}");
            let frames: Vec<_> = packed
                .chunks_exact(64)
                .map(|ev| {
                    [
                        u32::from_le_bytes(ev[..4].try_into().unwrap()),
                        u32::from_le_bytes(ev[4..8].try_into().unwrap()),
                    ]
                })
                .collect();
            eprintln!("{name}: {} events", frames.len());
            json!({"song":song, "start_length_frames":frames, "frames":audio.frames,
                "sample_rate":audio.sr, "channels":audio.channels,
                "packed":blake3::hash(&packed).to_string(),"pcm":hash.finalize().to_string()})
        };
        let first = run();
        assert_eq!(first, run(), "warm replay: {name}");
        let text = serde_json::to_string_pretty(&first).unwrap() + "\n";
        let expected = root.join(format!("{name}.json"));
        if std::env::args().nth(1).as_deref() == Some("--capture") {
            fs::write(expected, text).unwrap();
        } else {
            assert!(
                fs::read_to_string(expected).unwrap() == text,
                "baseline mismatch: {name}"
            );
        }
    }
}

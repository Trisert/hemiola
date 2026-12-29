// Release comparison adapter. Match the probe's raw outputs and hash work.
use hemiola::{engine, song};
use std::{env, fs, time::Instant};

fn main() {
    let src = fs::read_to_string(env::args().nth(1).unwrap()).unwrap();
    let runs: usize = env::args().nth(2).unwrap().parse().unwrap();
    assert!((1..=32).contains(&runs));
    for i in 0..runs {
        let start = Instant::now();
        let (song, plan) = song::compile_for_render(&src).unwrap();
        let (json, bytes, audio, name, samples) = match plan {
            Some((ir, packed)) => {
                let audio = engine::render_packed(&packed, -1).unwrap();
                (ir, packed, audio, "plan.hmp2", "stereo")
            }
            None => {
                let packed = engine::pack_events(&song, 48000).unwrap();
                let audio = engine::render_song(&song).unwrap();
                (song, packed, audio, "events.bin", "mono")
            }
        };
        print!("{json}");
        let mut raw = Vec::with_capacity(audio.pcm.len() * 4);
        for &sample in &audio.pcm {
            assert!(sample.is_finite());
            raw.extend_from_slice(&sample.to_le_bytes());
        }
        let hash = if samples == "mono" {
            "events.b3"
        } else {
            "plan.b3"
        };
        fs::write(hash, blake3::hash(&bytes).as_bytes()).unwrap();
        fs::write(format!("{samples}.b3"), blake3::hash(&raw).as_bytes()).unwrap();
        fs::write(name, bytes).unwrap();
        fs::write(format!("{samples}.f32le"), raw).unwrap();
        if runs > 1 {
            eprintln!("run {i} {}", start.elapsed().as_nanos());
        }
    }
}

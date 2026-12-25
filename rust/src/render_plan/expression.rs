use super::{Event, RenderPlan, SAMPLE_RATE, Value};

#[derive(Debug)]
pub(super) struct Motion {
    pub channel: u16,
    pub starts: Vec<usize>,
    pub cents: f64,
    pub hz: f64,
    pub delay: f64,
}
struct Style {
    gate: f64,
    join: bool,
    beats: f64,
    breath: f64,
    arc: f64,
    accent: f64,
}
impl Style {
    fn shape(&self, notes: &mut [&mut Event], beat: f64) {
        // Group near-simultaneous attacks before looking for the next chord.
        let mut pos = 0;
        while pos < notes.len() {
            let start = notes[pos].frame;
            let mut end = pos + 1;
            while end < notes.len() && notes[end].frame - start < 1200 {
                end += 1;
            }
            let next = notes.get(end).map(|n| n.frame);
            let phrase = beat * self.beats;
            let phase = ((start as f64 + 0.02 * SAMPLE_RATE) / phrase).fract();
            let dynamic = 1. + self.arc * (2. * (std::f64::consts::PI * phase).sin() - 1.);
            let boundary = next.is_some_and(|t| {
                (t as f64 + 960.) / phrase >= ((start as f64 + 960.) / phrase).floor() + 1.
            });
            for n in &mut notes[pos..end] {
                n.gain = (n.gain as f64 * dynamic * self.accent).clamp(0., 1.25) as f32;
                let mut len = n.length as f64 * self.gate;
                if let Some(t) = next {
                    let gap = (t - n.frame) as f64;
                    if boundary && self.breath > 0. {
                        len = len.min((gap - self.breath * 48.).max(gap * 0.35));
                    } else if self.join && gap <= len + 0.10 * SAMPLE_RATE {
                        len = len.max(gap + 480.);
                    }
                }
                n.length = len.round().max(1.) as u32;
            }
            pos = end;
        }
    }
}
pub(super) fn prepare(ir: &Value, plan: &mut RenderPlan) -> Result<Vec<Motion>, String> {
    let mut motions = vec![];
    for (i, ch) in ir["channels"].as_array().into_iter().flatten().enumerate() {
        let Some(v) = ch["params"].get("expression") else {
            continue;
        };
        let m = v.as_object().ok_or("expression must be an object")?;
        for k in m.keys() {
            if ![
                "articulation",
                "phraseBeats",
                "breathMs",
                "arc",
                "vibratoCents",
                "vibratoHz",
                "vibratoDelayMs",
            ]
            .contains(&k.as_str())
            {
                return Err(format!("unknown expression.{k}"));
            }
        }
        let number = |k: &str, d: f64, lo: f64, hi: f64| match m.get(k) {
            None => Ok(d),
            Some(x) => x
                .as_f64()
                .filter(|x| (lo..=hi).contains(x))
                .ok_or_else(|| format!("expression.{k} must be {lo}..{hi}")),
        };
        let (gate, join, accent) = match m.get("articulation").map(Value::as_str) {
            None | Some(Some("natural")) => (1., false, 1.),
            Some(Some("legato")) => (1., true, 1.),
            Some(Some("staccato")) => (0.48, false, 1.),
            Some(Some("tenuto")) => (1.06, false, 1.),
            Some(Some("marcato")) => (0.8, false, 1.14),
            _ => return Err("invalid expression.articulation".into()),
        };
        let style = Style {
            gate,
            join,
            accent,
            beats: number("phraseBeats", 8., 1., 128.)?,
            breath: number("breathMs", 0., 0., 500.)?,
            arc: number("arc", 0., 0., 0.6)?,
        };
        let mut notes: Vec<_> = plan
            .events
            .iter_mut()
            .filter(|n| n.channel as usize == i)
            .collect();
        style.shape(
            &mut notes,
            60. * SAMPLE_RATE / ir["meta"]["tempo"].as_f64().unwrap_or(120.),
        );
        let cents = number("vibratoCents", 0., 0., 60.)?;
        let hz = number("vibratoHz", 5.3, 2., 9.)?;
        let delay = number("vibratoDelayMs", 180., 0., 1000.)?;
        if cents > 0. {
            if !ch["params"]["sampler"].is_object() {
                return Err("vibrato requires sampled or SF2 audio".into());
            }
            motions.push(Motion {
                channel: i as u16,
                starts: notes.iter().map(|n| n.frame as usize).collect(),
                cents,
                hz,
                delay,
            });
        }
    }
    Ok(motions)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn phrasing() {
        let note = |frame| Event {
            frame,
            length: 22000,
            freq: 440.,
            gain: 0.5,
            channel: 0,
            preset: 0,
            seed: 1,
        };
        let mut a = [note(0), note(300), note(24000), note(48000)];
        Style {
            gate: 1.,
            accent: 1.,
            join: true,
            beats: 2.,
            breath: 100.,
            arc: 0.2,
        }
        .shape(&mut a.iter_mut().collect::<Vec<_>>(), 24000.);
        assert_eq!(a[0].length, 24480);
        assert_eq!(a[1].length, 24180);
        assert_eq!(a[2].length, 19200);
        assert!(a[0].gain < a[2].gain);
        assert_eq!(a[3].length, 22000);
    }
}

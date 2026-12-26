pub struct Workload {
    pub name: &'static str,
    pub description: &'static str,
    pub src_a: String,
    pub src_b: String,
}

pub fn make_workloads(bars: u32) -> Vec<Workload> {
    let reps2 = (bars / 2).max(1);
    let reps4 = (bars / 4).max(1);
    let clip4 = if bars.is_multiple_of(4) {
        format!("{{ bar: 0, repeat: {reps4} }}")
    } else {
        "{ bar: 0, repeat: 1 }".to_string()
    };
    let clip2 = if bars.is_multiple_of(2) {
        format!("{{ bar: 0, repeat: {reps2} }}")
    } else {
        "{ bar: 0, repeat: 1 }".to_string()
    };

    let build_synth = |master_gain_db: &str| {
        format!(
            "// @hemiola 2
const p = daw.project({{ title: 'Issue7 Synth', tempo: 120, bars: {bars}, master: {{ gainDb: {master_gain_db} }} }})
p.channel('kick', {{ synth: 'kick', gainDb: -6, cutoff: 3200 }})
p.channel('hat', {{ synth: 'hat', gainDb: -12 }})
p.channel('bass', {{ preset: 'acid_bass', gainDb: -7, cutoff: 1200, resonance: 0.45, attack: 0.005, release: 0.18 }})
p.channel('pad', {{
  preset: 'va_pad', gainDb: -12, attack: 0.18, decay: 0.5, sustain: 0.65, release: 0.8,
  filterMode: 'lowpass', resonance: 0.35, autoPan: {{ rateHz: 0.5, depth: 0.45 }},
  unison: {{ voices: 3, detuneCents: 10, spread: 0.65 }}
}})
p.channel('lead', {{ preset: 'fm_lead', gainDb: -10, attack: 0.01, release: 0.35, cutoff: 4200, delay: 0.25, delayFeedback: 0.32, delayMix: 0.22 }})
p.pattern('drums', {{ bars: 2 }})
  .steps('kick', 'x...x...x...x...x...x...x...x...', {{ dur: 0.25 }})
  .steps('hat', '..x...x...x..xx...x...x...x..xx.', {{ dur: 0.08, vel: 0.8 }})
p.pattern('bass', {{ bars: 2 }}).notes('bass', [
  {{ beat: 0, dur: 0.5, note: 'c2', vel: 0.9 }}, {{ beat: 1, dur: 0.5, note: 'c2', vel: 0.75 }},
  {{ beat: 2, dur: 0.5, note: 'eb2', vel: 0.85 }}, {{ beat: 3, dur: 0.5, note: 'g2', vel: 0.8 }},
  {{ beat: 4, dur: 0.5, note: 'ab1', vel: 0.9 }}, {{ beat: 5, dur: 0.5, note: 'ab1', vel: 0.75 }},
  {{ beat: 6, dur: 0.5, note: 'bb1', vel: 0.85 }}, {{ beat: 7, dur: 0.5, note: 'd2', vel: 0.8 }}
])
p.pattern('pad', {{ bars: 4 }}).fromStrudel('pad', strudel.note('[c3,g3,bb3] [ab2,eb3,g3] [eb2,bb2,g3] [bb2,f3,d4]'))
p.pattern('lead', {{ bars: 4 }}).fromStrudel('lead', strudel.note('g4 bb4 c5 eb5 d5 c5 bb4 g4').gain('0.85 0.7 0.9 0.75 0.85 0.7 0.8 0.7'))
p.clip('drums', {clip2})
p.clip('bass', {clip2})
p.clip('pad', {clip4})
p.clip('lead', {clip4})
p.automateCurve('pad.cutoff', {{ bar: 0, val: 600 }}, {{ bar: {bars}, val: 2800 }}, [900, 2600], 16)
"
        )
    };

    let build_sampler = |master_gain_db: &str| {
        format!(
            "// @hemiola 2
const p = daw.project({{ title: 'Issue7 Sampler', tempo: 120, bars: {bars}, master: {{ gainDb: {master_gain_db} }} }})
p.channel('keys', {{
  preset: 'epiano', gainDb: -8,
  sampler: {{
    gain: 0.9, attack: 0.005, release: 0.12,
    zones: [
      {{ file: 'tone_low.wav', root: 57, high: 63 }},
      {{ file: 'tone_high.wav', root: 69, low: 64, minVelocity: 0.0, maxVelocity: 0.75, loop: true, loopStart: 2400, pingPong: true }},
      {{ file: 'tone_high.wav', root: 69, low: 64, minVelocity: 0.75, maxVelocity: 1.0, roundRobin: 1 }},
      {{ file: 'tone_alt.wav', root: 69, low: 64, minVelocity: 0.75, maxVelocity: 1.0, roundRobin: 1 }}
    ]
  }},
  expression: {{ articulation: 'legato', phraseBeats: 8, arc: 0.14, vibratoCents: 10, vibratoHz: 5.1, vibratoDelayMs: 120 }}
}})
p.channel('pluck', {{
  preset: 'epiano', gainDb: -10, pan: 0.25,
  sampler: {{ gain: 0.85, attack: 0.003, release: 0.18, zones: [{{ file: 'tone_high.wav', root: 69 }}] }},
  convolution: {{ ir: 'ir_short.wav', mix: 0.22 }}
}})
p.channel('bass', {{
  preset: 'epiano', gainDb: -7, pan: -0.15,
  sampler: {{ gain: 0.95, attack: 0.004, release: 0.09, zones: [{{ file: 'tone_low.wav', root: 57 }}] }}
}})
p.pattern('keys', {{ bars: 2 }}).notes('keys', [
  {{ beat: 0, dur: 1.2, note: 'a3', vel: 0.7 }}, {{ beat: 1, dur: 1.0, note: 'c4', vel: 0.65 }},
  {{ beat: 2, dur: 0.9, note: 'e4', vel: 0.85 }}, {{ beat: 3, dur: 0.9, note: 'g4', vel: 0.88 }},
  {{ beat: 4, dur: 1.2, note: 'f3', vel: 0.68 }}, {{ beat: 5, dur: 1.0, note: 'a4', vel: 0.9 }},
  {{ beat: 6, dur: 0.9, note: 'c5', vel: 0.82 }}, {{ beat: 7, dur: 0.9, note: 'e4', vel: 0.72 }}
])
p.pattern('pluck', {{ bars: 2 }}).notes('pluck', [
  {{ beat: 0.5, dur: 0.5, note: 'e5', vel: 0.75 }}, {{ beat: 2.5, dur: 0.5, note: 'c5', vel: 0.7 }},
  {{ beat: 4.5, dur: 0.5, note: 'a4', vel: 0.8 }}, {{ beat: 6.5, dur: 0.5, note: 'g4', vel: 0.72 }}
])
p.pattern('bass', {{ bars: 2 }}).notes('bass', [
  {{ beat: 0, dur: 1.5, note: 'a2', vel: 0.9 }}, {{ beat: 2, dur: 1.5, note: 'c3', vel: 0.85 }},
  {{ beat: 4, dur: 1.5, note: 'f2', vel: 0.9 }}, {{ beat: 6, dur: 1.5, note: 'g2', vel: 0.85 }}
])
p.clip('keys', {clip2})
p.clip('pluck', {clip2})
p.clip('bass', {clip2})
"
        )
    };

    let build_bus = |master_gain_db: &str| {
        format!(
            "// @hemiola 2
const p = daw.project({{ title: 'Issue7 Bus', tempo: 120, bars: {bars}, master: {{ gainDb: {master_gain_db} }} }})
p.send('verb', {{ type: 'reverb', decay: 2.2, damp: 0.45 }})
p.send('echo', {{ type: 'delay', timeBeats: 0.75, feedback: 0.35, cutoff: 3000 }})
p.send('chorus', {{ type: 'chorus', rate: 0.8, depth: 0.35, mix: 0.4 }})
p.bus('mix_sub', {{ gainDb: -1.0, insert: {{ comp: {{ threshDb: -10, ratio: 2.5 }} }} }})
p.bus('drums', {{ bus: 'mix_sub', gainDb: -1.5, insert: {{ cutoff: 9500, drive: 0.15, comp: {{ threshDb: -12, ratio: 3.0 }} }} }})
p.bus('synths', {{ bus: 'mix_sub', gainDb: -2.0, pan: -0.05, insert: {{ cutoff: 4800, drive: 0.1, comp: {{ threshDb: -14, ratio: 2.2 }} }} }})
p.bus('leads', {{ bus: 'mix_sub', gainDb: -1.5, pan: 0.08, insert: {{ cutoff: 6200, comp: {{ threshDb: -12, ratio: 2.0 }} }} }})
p.channel('kick', {{ synth: 'kick', bus: 'drums', gainDb: -5, cutoff: 3400 }})
p.channel('hat', {{ synth: 'hat', bus: 'drums', gainDb: -12, sends: {{ echo: 0.15 }} }})
p.channel('bass', {{ synth: 'pluck', bus: 'synths', gainDb: -7, cutoff: 1400, sidechain: {{ source: 'kick', depth: 0.75, release: 0.18 }} }})
p.channel('pad', {{ preset: 'fm_warm_pad', bus: 'synths', gainDb: -11, attack: 0.2, release: 0.8, cutoff: 2200, sends: {{ verb: 0.38, chorus: 0.3 }}, sidechain: {{ source: 'kick', depth: 0.65, release: 0.22 }} }})
p.channel('lead', {{ preset: 'fm_lead', bus: 'leads', gainDb: -10, attack: 0.01, release: 0.4, cutoff: 4200, sends: {{ echo: 0.25, verb: 0.2 }} }})
p.channel('arp', {{ synth: 'pluck', bus: 'leads', gainDb: -12, pan: -0.3, cutoff: 3600, sends: {{ chorus: 0.25, echo: 0.18 }} }})
p.pattern('drums', {{ bars: 2 }})
  .steps('kick', 'x...x...x...x...x...x...x...x...', {{ dur: 0.25 }})
  .steps('hat', '..x...x...x..xx...x...x...x..xx.', {{ dur: 0.08, vel: 0.82 }})
p.pattern('bass', {{ bars: 2 }}).notes('bass', [
  {{ beat: 0, dur: 0.75, note: 'c2', vel: 0.9 }}, {{ beat: 1.5, dur: 0.5, note: 'eb2', vel: 0.75 }},
  {{ beat: 2, dur: 0.75, note: 'g2', vel: 0.85 }}, {{ beat: 3.5, dur: 0.5, note: 'bb1', vel: 0.7 }},
  {{ beat: 4, dur: 0.75, note: 'ab1', vel: 0.9 }}, {{ beat: 5.5, dur: 0.5, note: 'c2', vel: 0.75 }},
  {{ beat: 6, dur: 0.75, note: 'eb2', vel: 0.85 }}, {{ beat: 7.5, dur: 0.5, note: 'bb1', vel: 0.7 }}
])
p.pattern('pad', {{ bars: 4 }}).fromStrudel('pad', strudel.note('[c3,g3,bb3,d4] [ab2,eb3,g3,c4] [eb2,bb2,d3,g3] [bb2,f3,a3,d4]'))
p.pattern('lead', {{ bars: 4 }}).fromStrudel('lead', strudel.note('g4 bb4 c5 eb5 d5 c5 bb4 g4').gain('0.85 0.7 0.9 0.75 0.85 0.7 0.8 0.7'))
p.pattern('arp', {{ bars: 2 }}).fromStrudel('arp', strudel.note('c4 eb4 g4 bb4 g4 eb4 c4 bb3'))
p.clip('drums', {clip2})
p.clip('bass', {clip2})
p.clip('pad', {clip4})
p.clip('lead', {clip4})
p.clip('arp', {clip2})
p.automate('pad.cutoff', [{{ bar: 0, val: 900, curve: 'linear' }}, {{ bar: {bars}, val: 2500, curve: 'exp' }}])
p.automate('lead.gain', [{{ bar: 0, val: -12 }}, {{ bar: {bars}, val: -8 }}])
"
        )
    };

    vec![
        Workload {
            name: "synth",
            description: "5 channels (va_pad unison=3 + autoPan + automateCurve, acid_bass, fm_lead delay, kick, hat); no sampler/buses",
            src_a: build_synth("-0.1"),
            src_b: build_synth("-0.2"),
        },
        Workload {
            name: "sampler",
            description: "3 synthetic-WAV channels (velocity/round-robin/pingPong loop + vibrato expression + 0.25s IR convolution)",
            src_a: build_sampler("-0.1"),
            src_b: build_sampler("-0.2"),
        },
        Workload {
            name: "bus",
            description: "6 synth channels -> 3 child buses -> mix_sub (cutoff/drive/comp inserts), reverb/delay/chorus sends, sidechain, automation",
            src_a: build_bus("-0.1"),
            src_b: build_bus("-0.2"),
        },
    ]
}

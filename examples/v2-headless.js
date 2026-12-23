// @hemiola 2
// Headless v2 project (ProjectIR v1): clean namespace, channels, patterns, clips, automation.
// In v2 only daw / strudel / music are provided as globals; these names are free:
const signal = 'free in v2'
const stack = 'free too'
const gain = 0

const proj = daw.project({ title: 'Neon Headless', tempo: 110, bars: 8, swing: 0.08 })

proj.send('echo', { type: 'delay', timeBeats: 0.75, feedback: 0.35, cutoff: 3200 })
proj.send('verb', { type: 'reverb', decay: 2.2, damp: 0.4 })
proj.bus('drums', { gainDb: -1.5, insert: { comp: { threshDb: -10, ratio: 3 } } })

proj.channel('kick', { synth: 'kick', bus: 'drums', gainDb: -7, cutoff: 3200, groove: { humanize: 0.004, humanizeGain: 0.1 } })
proj.channel('hat', { synth: 'hat', bus: 'drums', gainDb: -13, sends: { echo: 0.1 }, groove: { swing: 0.33, humanize: 0.006, humanizeGain: 0.25 } })
proj.channel('bass', { synth: 'pluck', gainDb: -7, cutoff: 1400, groove: { swing: 0.08, humanize: 0.004, humanizeGain: 0.12 } })
proj.channel('pad', { preset: 'fm_warm_pad', gainDb: -13, attack: 0.35, decay: 0.7, sustain: 0.5, release: 1.2, cutoff: 2200, delay: 0.4, delayFeedback: 0.3, delayMix: 0.2, sends: { verb: 0.4 }, groove: { humanize: 0.01 } })
proj.channel('lead', { preset: 'fm_lead', gainDb: -11, attack: 0.01, release: 0.45, cutoff: 4200, delay: 0.375, delayFeedback: 0.35, delayMix: 0.25, sends: { echo: 0.2 }, groove: { swing: 0.18, humanize: 0.005, humanizeGain: 0.12 } })

// 2-bar drum patterns, repeated 4x = 8 bars.
proj.pattern('kick', { bars: 2 }).steps('kick', 'x...x...x...x...x...x...x...x...', { dur: 0.25 })
proj.pattern('hat', { bars: 2 }).steps('hat', '..x...x...x..xx...x...x...x..xx.', { dur: 0.08, vel: 0.85 })

// 4-bar bass line (explicit piano-roll notes).
proj.pattern('bass', { bars: 4 }).notes('bass', [
  { beat: 0, dur: 0.75, note: 'c2', vel: 0.9 }, { beat: 1.5, dur: 0.5, note: 'eb2', vel: 0.7 },
  { beat: 2, dur: 0.75, note: 'g2', vel: 0.85 }, { beat: 3.5, dur: 0.5, note: 'bb1', vel: 0.7 },
  { beat: 4, dur: 0.75, note: 'ab1', vel: 0.9 }, { beat: 5.5, dur: 0.5, note: 'c2', vel: 0.7 },
  { beat: 6, dur: 0.75, note: 'eb2', vel: 0.85 }, { beat: 7.5, dur: 0.5, note: 'ab1', vel: 0.7 },
  { beat: 8, dur: 0.75, note: 'eb2', vel: 0.9 }, { beat: 9.5, dur: 0.5, note: 'g2', vel: 0.7 },
  { beat: 10, dur: 0.75, note: 'bb2', vel: 0.85 }, { beat: 11.5, dur: 0.5, note: 'eb2', vel: 0.7 },
  { beat: 12, dur: 0.75, note: 'bb1', vel: 0.9 }, { beat: 13.5, dur: 0.5, note: 'd2', vel: 0.7 },
  { beat: 14, dur: 0.75, note: 'f2', vel: 0.85 }, { beat: 15.5, dur: 0.5, note: 'bb1', vel: 0.7 },
])

// Strudel bridge: chord progression + lead line, converted to IR notes.
proj.pattern('pad', { bars: 4 }).fromStrudel('pad', strudel.note('[c3,g3,bb3,d4] [ab2,eb3,g3,c4] [eb2,bb2,d3,g3] [bb2,f3,a3,d4]'))
proj.pattern('lead', { bars: 4 }).fromStrudel('lead', strudel.note('g4 bb4 c5 eb5 d5 c5 bb4 g4').gain('0.9 0.7 0.85 0.75 0.9 0.7 0.8 0.7'))

// Playlist: 8 bars total.
proj.clip('kick', { bar: 0, repeat: 4 })
proj.clip('hat', { bar: 0, repeat: 4 })
proj.clip('bass', { bar: 0, repeat: 2 })
proj.clip('pad', { bar: 0, repeat: 2 })
proj.clip('lead', { bar: 0, repeat: 2, transpose: 0 })

// Automation curves (not yet applied by the temporary v1 bridge; will be honored by S2).
proj.automate('pad.cutoff', [
  { bar: 0, val: 900, curve: 'linear' },
  { bar: 4, val: 2600, curve: 'exp' },
  { bar: 8, val: 1300, curve: 'linear' },
])
proj.automate('lead.gain', [{ bar: 2, val: -9 }, { bar: 6, val: -4 }])

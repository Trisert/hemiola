// @hemiola 2
// Synthetic HMP2 v2 layout fixture (nested buses, bus inserts, channel ADSR/echo, delay cutoff).
const proj = daw.project({
  title: 'Issue 30 HMP2 V2',
  tempo: 120,
  bars: 2,
  swing: 0.08,
  master: { gainDb: -1, ceilingDb: -1 },
})

proj.send('verb', { type: 'reverb', decay: 1.8, damp: 0.4 })
proj.send('echo', { type: 'delay', time: 0.3, feedback: 0.32, cutoff: 3200 })

proj.bus('group', { gainDb: -1, pan: 0.15 })
proj.bus('drums', {
  bus: 'group',
  gainDb: -1.5,
  pan: -0.25,
  insert: { cutoff: 4500, drive: 0.15, comp: { threshDb: -14, ratio: 3.5 } },
})

proj.channel('kick', { synth: 'kick', bus: 'drums', gainDb: -4, pan: -0.2 })
proj.channel('hat', {
  synth: 'hat',
  bus: 'drums',
  gainDb: -10,
  pan: 0.7,
  sends: { echo: 0.15 },
  groove: { swing: 0.25, humanize: 0.004, humanizeGain: 0.15 },
})
proj.channel('pad', {
  preset: 'warm_pad',
  bus: 'group',
  gainDb: -8,
  pan: -0.7,
  attack: 0.08,
  decay: 0.3,
  sustain: 0.55,
  release: 0.4,
  cutoff: 2100,
  delay: 0.25,
  delayFeedback: 0.28,
  delayMix: 0.22,
  sends: { verb: 0.35 },
})
proj.channel('lead', {
  preset: 'bell',
  gainDb: -7,
  pan: 0.6,
  attack: 0.01,
  decay: 0.25,
  sustain: 0.4,
  release: 0.3,
  cutoff: 3600,
  delay: 0.18,
  delayFeedback: 0.3,
  delayMix: 0.2,
  sends: { echo: 0.25 },
})

proj.pattern('groove', { bars: 1 })
  .steps('kick', 'x...x...x...x...', { dur: 0.25, vel: 0.9 })
  .steps('hat', '..x...x...x..xx.', { dur: 0.1, vel: 0.8 })
  .notes('pad', [
    { beat: 0, dur: 2, note: 'c3', vel: 0.75 },
    { beat: 2, dur: 2, note: 'g3', vel: 0.7 },
  ])
  .notes('lead', [
    { beat: 0, dur: 0.5, note: 'e4', vel: 0.85 },
    { beat: 1, dur: 0.5, note: 'g4', vel: 0.8 },
    { beat: 2, dur: 0.5, note: 'b4', vel: 0.85 },
    { beat: 3, dur: 0.5, note: 'c5', vel: 0.75 },
  ])

proj.clip('groove', { bar: 0, repeat: 2 })

proj.automate('pad.cutoff', [
  { bar: 0, val: 1000, curve: 'linear' },
  { bar: 1, val: 2800, curve: 'exp' },
  { bar: 2, val: 1400, curve: 'linear' },
])
proj.automate('lead.pan', [
  { bar: 0, val: -0.6, curve: 'linear' },
  { bar: 2, val: 0.6, curve: 'linear' },
])

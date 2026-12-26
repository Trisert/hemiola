// @hemiola 2
// Synthetic HMP2 v1 layout fixture (no buses, no channel ADSR/echo, no delay cutoff).
// Passes master.bypassComp/comp to verify shared/daw.js emission behavior (bit 1 stays 0).
const proj = daw.project({
  title: 'Issue 30 HMP2 V1',
  tempo: 120,
  bars: 1,
  swing: 0.06,
  master: {
    gainDb: -1.5,
    ceilingDb: -0.5,
    bypassComp: true,
    comp: { threshDb: -10, ratio: 4 },
  },
})

proj.send('verb', { type: 'reverb', decay: 1.6, damp: 0.35 })
proj.send('echo', { type: 'delay', time: 0.25, feedback: 0.3 })
proj.send('cho', { type: 'chorus', rate: 0.7, depth: 0.6, mix: 0.4 })

proj.channel('kick', { synth: 'kick', gainDb: -4, pan: 0 })
proj.channel('bass', { synth: 'pluck', gainDb: -5, pan: -0.6, cutoff: 1600 })
proj.channel('lead', {
  preset: 'bell',
  gainDb: -6,
  pan: 0.65,
  cutoff: 2600,
  sends: { verb: 0.3, echo: 0.2, cho: 0.15 },
})

proj.pattern('beat', { bars: 1 })
  .steps('kick', 'x...x...x...x...', { dur: 0.25, vel: 0.9 })
  .notes('bass', [
    { beat: 0, dur: 0.75, note: 'c2', vel: 0.9 },
    { beat: 2, dur: 0.75, note: 'g2', vel: 0.85 },
  ])
  .notes('lead', [
    { beat: 0, dur: 0.5, note: 'c4', vel: 0.8 },
    { beat: 1, dur: 0.5, note: 'e4', vel: 0.75 },
    { beat: 2, dur: 0.5, note: 'g4', vel: 0.85 },
    { beat: 3, dur: 0.5, note: 'c5', vel: 0.8 },
  ])

proj.clip('beat', { bar: 0, repeat: 1 })

proj.automate('lead.cutoff', [
  { bar: 0, val: 900, curve: 'linear' },
  { bar: 0.5, val: 3200, curve: 'exp' },
  { bar: 1, val: 1600, curve: 'linear' },
])
proj.automate('bass.gainDb', [
  { bar: 0, val: -5, curve: 'step' },
  { bar: 0.5, val: -8, curve: 'step' },
])

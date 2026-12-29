// @hemiola 2
const p = daw.project({title: 'Stereo probe', tempo: 123, bars: 2,
  master: {gainDb: -1, bypassComp: false}})
p.channel('left', {preset: 'bell', pan: -0.75, gainDb: -4})
p.channel('right', {synth: 'pluck', pan: 0.65, gainDb: -3})
p.channel('pulse', {synth: 'kick', gainDb: -5})
p.pattern('phrase', {bars: 1}).notes('left', [
  {beat: 1, dur: 0.5, note: 'e4', vel: 0.7},
  {beat: 0, dur: 0.75, note: 'c4', accent: true},
]).notes('right', [{beat: 0.5, dur: 0.25, note: 'g3'}])
p.pattern('drums', {bars: 1}).steps('pulse', 'x.......x.......')
p.clip('phrase', {bar: 0, repeat: 2, transpose: 2})
p.clip('drums', {bar: 0, repeat: 2})

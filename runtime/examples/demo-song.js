// Demo song for PsychoScript + Strudel with real mini-notation.
// One Strudel cycle = 4 beats, so at 120 BPM a cycle lasts 2 seconds.
const title = 'Blood on the Grid'
const tempo = 120
const durationSec = 8

const kick = s("bd ~ bd ~ bd ~ bd ~")
const hat = s("hh hh ~ hh hh ~ hh hh")
const bass = note("c2 c2 g2 c2 eb2 c2 f2 d2")
const lead = note("c4 [e4 g4] c5 [g4 e4] c4 [e4 g4] [c5 e5] [d5 c5]").every(2, (x) => x.rev())

const tracks = [
  { name: 'kick', timbre: 2, gain: 0.95, pat: kick },
  { name: 'hat', timbre: 3, gain: 0.35, pat: hat },
  { name: 'bass', timbre: 1, gain: 0.55, pat: bass },
  { name: 'lead', timbre: 0, gain: 0.38, pat: lead },
]

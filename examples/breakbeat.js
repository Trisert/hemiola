// Broken-beat sketch with syncopated kick and snare.
const title = 'Broken Glass'
const tempo = 132
const durationSec = 8

const kick = s("bd ~ [~ bd] ~ bd ~ ~ bd")
const snare = s("~ ~ sd ~ ~ ~ sd ~")
const hats = s("hh*2 hh ~ hh*2 hh hh")
const bass = note("c2 ~ c2 c2 ~ eb2 ~ g2")
const lead = note("g4 [bb4 c5] d5 [c5 bb4]").every(2, (p) => p.fast(2))

const tracks = [
  { name: 'kick', timbre: 2, gain: 0.95, pat: kick },
  { name: 'snare', timbre: 2, gain: 0.55, pat: snare },
  { name: 'hats', timbre: 3, gain: 0.3, pat: hats },
  { name: 'bass', timbre: 1, gain: 0.5, pat: bass },
  { name: 'lead', timbre: 0, gain: 0.3, pat: lead },
]

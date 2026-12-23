// Minimal pulse: one kick, one bass line.
const title = 'Minimal Pulse'
const tempo = 120
const durationSec = 8

const kick = s("bd ~ bd ~ bd ~ bd ~")
const bass = note("c2 ~ g2 ~ c2 ~ eb2 ~")

const tracks = [
  { name: 'kick', timbre: 2, gain: 0.9, pat: kick },
  { name: 'bass', timbre: 1, gain: 0.6, pat: bass },
]

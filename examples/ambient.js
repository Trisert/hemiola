// Slow ambient sketch.
const title = 'Slow Orbit'
const tempo = 72
const durationSec = 12

const pulse = s("bd ~ ~ ~ ~ ~ ~ ~").slow(2)
const air = note("c3 g3 e4 b4 c4 g4 e4 b4").slow(2)
const shimmer = note("c5 e5 g5 b5 [e5 g5] d5 [b4 e5]").every(2, (p) => p.rev())

const tracks = [
  { name: 'pulse', timbre: 2, gain: 0.75, pat: pulse },
  { name: 'air', timbre: 0, gain: 0.32, pat: air },
  { name: 'shimmer', timbre: 1, gain: 0.35, pat: shimmer },
]

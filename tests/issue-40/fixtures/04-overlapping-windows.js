// Synthetic legacy v1 fixture: overlapping time windows and stable event ordering.
// Exercises superimpose(), off(), compress(), and same-timestamp multi-track hits.
const title = 'Issue 40 Overlapping Windows'
const tempo = 120
const durationSec = 3

const sustained = note('c4 e4')
  .superimpose((x) => x.late(0.125), (x) => x.fast(2))

const echoLayer = note('g4 a4 b4')
  .off(0.1875, (x) => x.rev())

const compressedA = note('d3 f3 a3').compress(0.1, 0.75)
const compressedB = note('e3 g3 b3').compress(0.25, 0.9)

const tracks = [
  { name: 'sustained', timbre: 0, gain: 0.24, release: 0.35, pat: sustained },
  { name: 'echo_layer', timbre: 0, gain: 0.2, pat: echoLayer },
  { name: 'comp_a', timbre: 1, gain: 0.3, pat: compressedA },
  { name: 'comp_b', timbre: 1, gain: 0.3, pat: compressedB },
]

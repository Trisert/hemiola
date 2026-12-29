// Synthetic legacy v1 fixture: nested Strudel combinators and recursive subdivision.
// Exercises slowcat, fast, slow, every, when, within, rev, early, late, and nested mini-notation.
const title = 'Issue 40 Nested Transforms'
const tempo = 120
const durationSec = 4

const motifA = note('[c4 [e4 g4]] <a3 b3> [d4 f4]')
const motifB = note('g4 [f4 [e4 d4]] c4*2')

const nested = slowcat(motifA, motifB)
  .every(2, (x) => x.rev())
  .within(0.25, 0.75, (x) => x.fast(2))

const shifted = note('c3 e3 g3')
  .slow(2)
  .when(slowcat(false, true), (x) => x.late(0.125))

const accent = note('c5 g4')
  .fast(2)
  .early(0.0625)

const tracks = [
  { name: 'nested', timbre: 0, gain: 0.34, cutoff: 3200, pat: nested },
  { name: 'shifted', timbre: 1, gain: 0.42, pat: shifted },
  { name: 'accent', timbre: 0, gain: 0.2, attack: 0.01, release: 0.18, pat: accent },
]

// Synthetic legacy v1 fixture: deterministic seeded variation via Strudel RNG and groove.
// Covers seed(), degradeBy(), sometimesBy(), shuffle(), choose(), chooseCycles(),
// and converter-side track-seeded swing/humanize/humanizeGain.
const title = 'Issue 40 Seeded Variation'
const tempo = 112.5
const durationSec = 3.2

const seedMotif = note('c4 d4 e4 f4 g4 a4 b4 c5')
const degradedA = seedMotif.degradeBy(0.35).seed(40)
const degradedB = seedMotif.degradeBy(0.35).seed(41)
const sometimesSeeded = note('c3 e3 g3 b3').sometimesBy(0.5, (x) => x.fast(2)).seed(42)
const shuffledSeeded = note('c4 e4 g4 c5').shuffle(4).seed(43)
const chosenSeeded = note(choose('c3', 'eb3', 'g3', 'bb3').segment(4)).seed(44)
const chosenCycles = chooseCycles(note('f4 a4'), note('g4 b4')).seed(45)
const grooveSeeded = s('hh hh hh hh hh hh hh hh')

const tracks = [
  { name: 'degraded_a', timbre: 0, gain: 0.25, pat: degradedA },
  { name: 'degraded_b', timbre: 0, gain: 0.25, pat: degradedB },
  { name: 'sometimes_seeded', timbre: 1, gain: 0.3, pat: sometimesSeeded },
  { name: 'shuffled_seeded', timbre: 0, gain: 0.22, pat: shuffledSeeded },
  { name: 'chosen_seeded', timbre: 1, gain: 0.28, pat: chosenSeeded },
  { name: 'chosen_cycles', timbre: 0, gain: 0.2, pat: chosenCycles },
  {
    name: 'groove_seeded',
    timbre: 3,
    gain: 0.2,
    swing: 0.25,
    humanize: 0.008,
    humanizeGain: 0.2,
    pat: grooveSeeded,
  },
]

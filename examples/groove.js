// Groove sketch: swing/humanize, gain accents, FM envelope + low-pass + echo, two sections.
const title = 'Orbital Shuffle'
const tempo = 96
const durationSec = 20

// Two bars per chord -> 8 bars = 20 s at 96 BPM (one cycle = one bar = 2.5 s).
const pad = slowcat(
  stack(note("c3"), note("g3"), note("bb3"), note("d4")),
  stack(note("ab2"), note("eb3"), note("g3"), note("c4")),
  stack(note("eb2"), note("bb2"), note("d3"), note("g3")),
  stack(note("bb2"), note("f3"), note("a3"), note("d4")),
  stack(note("c3"), note("g3"), note("bb3"), note("d4")),
  stack(note("ab2"), note("eb3"), note("g3"), note("c4")),
  stack(note("eb2"), note("bb2"), note("d3"), note("g3")),
  stack(note("bb2"), note("f3"), note("a3"), note("d4")),
)

const bassA = [
  note("c2 ~ c2 ~ eb2 ~ g2 ~"),
  note("ab1 ~ ab1 ~ c2 ~ eb2 ~"),
  note("eb2 ~ eb2 ~ g2 ~ bb1 ~"),
  note("bb1 ~ bb1 ~ d2 ~ f2 ~"),
]
const bassB = [
  note("c2 c2 ~ eb2 c2 g2 ~ c2"),
  note("ab1 ab1 ~ c2 ab1 eb2 ~ ab1"),
  note("eb2 eb2 ~ g2 eb2 bb2 ~ eb2"),
  note("bb1 bb1 ~ d2 bb1 f2 ~ bb1"),
]
const bass = slowcat(bassA[0], bassA[1], bassA[2], bassA[3], bassB[0], bassB[1], bassB[2], bassB[3])

const kickA = s("bd ~ ~ ~ bd ~ ~ ~")
const kickB = s("bd ~ bd ~ bd ~ bd ~")
const kickFill = s("bd ~ bd ~ bd bd bd ~")
const kick = slowcat(kickA, kickA, kickA, kickA, kickB, kickB, kickB, kickFill)

const hatA = s("hh ~ hh hh ~ hh ~ hh").gain("0.85 0.5 0.7 0.65 0.5 0.8 0.5 0.6")
const hatB = s("hh ~ hh hh ~ hh hh hh").gain("0.9 0.5 0.7 0.6 0.55 0.8 0.65 0.75")
const hat = slowcat(hatA, hatA, hatA, hatA, hatB, hatB, hatB, hatB)

const leadA = [
  note("g4 ~ bb4 c5 ~ eb5 ~ d5"),
  note("c5 ~ bb4 g4 ~ eb4 ~ ~"),
  note("g4 ~ bb4 c5 ~ g5 ~ f5"),
  note("d5 ~ c5 bb4 ~ f4 ~ ~"),
]
const leadB = [
  note("g4 bb4 c5 eb5 d5 c5 bb4 g4"),
  note("c5 eb5 g5 ~ f5 eb5 c5 ~"),
  note("g4 bb4 d5 g5 f5 d5 bb4 g4"),
  note("f4 bb4 d5 f5 eb5 d5 c5 bb4"),
]
const lead = slowcat(leadA[0], leadA[1], leadA[2], leadA[3], leadB[0], leadB[1], leadB[2], leadB[3])

const tracks = [
  { name: 'kick', timbre: 2, gain: 0.62, humanize: 0.004, humanizeGain: 0.12, cutoff: 3500, pat: kick },
  { name: 'hat', timbre: 3, gain: 0.26, swing: 0.33, humanize: 0.007, humanizeGain: 0.28, pat: hat },
  { name: 'bass', timbre: 1, gain: 0.55, swing: 0.08, humanize: 0.004, humanizeGain: 0.14, cutoff: 1400, pat: bass },
  { name: 'pad', timbre: 0, gain: 0.18, attack: 0.35, decay: 0.7, sustain: 0.5, release: 0.9, cutoff: 2100, delay: 0.42, delayFeedback: 0.3, delayMix: 0.2, pat: pad },
  { name: 'lead', timbre: 0, gain: 0.30, attack: 0.01, release: 0.45, cutoff: 4200, delay: 0.375, delayFeedback: 0.35, delayMix: 0.26, swing: 0.2, humanize: 0.006, humanizeGain: 0.16, pat: lead },
]

// Synthetic legacy v1 fixture: polyphony across all four legacy timbres and FX fields.
// Exercises stack(), mini-notation chords [a,b,c], ADSR, cutoff, and mono delay.
const title = 'Issue 40 Polyphony'
const tempo = 120
const durationSec = 2

const chordPad = stack(
  note('c3'),
  note('g3'),
  note('bb3'),
  note('d4'),
)
const miniChord = note('[c4,e4,g4] [d4,f4,a4]')
const bass = note('c2 ~ g2 eb2')
const kick = s('bd ~ bd ~')
const snare = s('~ sd ~ sd')
const hat = s('hh hh hh hh')

const tracks = [
  {
    name: 'pad',
    timbre: 0,
    gain: 0.18,
    attack: 0.05,
    decay: 0.4,
    sustain: 0.5,
    release: 0.3,
    cutoff: 2400,
    delay: 0.25,
    delayFeedback: 0.3,
    delayMix: 0.2,
    pat: chordPad,
  },
  { name: 'keys', timbre: 0, gain: 0.16, pat: miniChord },
  { name: 'bass', timbre: 1, gain: 0.48, cutoff: 1400, pat: bass },
  { name: 'kick', timbre: 2, gain: 0.72, pat: kick },
  { name: 'snare', timbre: 2, gain: 0.4, pat: snare },
  { name: 'hat', timbre: 3, gain: 0.24, pat: hat },
]

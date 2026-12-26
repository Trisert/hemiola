// Synthetic legacy v1 fixture exercising all 4 timbres, groove, ADSR, cutoff and mono echo.
const title = 'Issue 30 V1 Legacy'
const tempo = 120
const durationSec = 2

const kick = s('bd ~ bd ~')
const hat = s('hh hh hh hh')
const bass = note('c2 ~ g2 ~')
const lead = note('c4 e4 g4 c5')

const tracks = [
  { name: 'kick', timbre: 2, gain: 0.9, pat: kick },
  { name: 'hat', timbre: 3, gain: 0.32, swing: 0.25, humanize: 0.005, humanizeGain: 0.15, pat: hat },
  { name: 'bass', timbre: 1, gain: 0.55, pat: bass },
  {
    name: 'lead',
    timbre: 0,
    gain: 0.4,
    attack: 0.02,
    release: 0.25,
    cutoff: 2200,
    delay: 0.18,
    delayFeedback: 0.35,
    delayMix: 0.25,
    pat: lead,
  },
]

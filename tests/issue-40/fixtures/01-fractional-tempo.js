// Synthetic legacy v1 fixture: fractional tempo and non-integer cycle count.
// At 127.3 BPM, one 4-beat cycle is (60 / 127.3) * 4 ~= 1.88531029 s.
// durationSec = 2.85 spans ~= 1.5116875 cycles, exercising fractional frame rounding.
const title = 'Issue 40 Fractional Tempo'
const tempo = 127.3
const durationSec = 2.85

const lead = note('c4 e4 g4 [b4 d5]')
const bass = note('c2 ~ g2 ~ [f2 a2]')
const pulse = s('bd ~ hh bd ~')

const tracks = [
  { name: 'lead', timbre: 0, gain: 0.36, pat: lead },
  { name: 'bass', timbre: 1, gain: 0.45, pat: bass },
  { name: 'pulse', timbre: 2, gain: 0.55, pat: pulse },
]

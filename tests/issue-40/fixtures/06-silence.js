// Synthetic legacy v1 fixture: pure silence (empty events, zero packed buffer, zero PCM).
const title = 'Issue 40 Silence'
const tempo = 120
const durationSec = 1

const tracks = [
  { name: 'rests', timbre: 0, gain: 0.5, pat: note('~ ~ ~ ~') },
  { name: 'muted', timbre: 1, gain: 0, pat: note('c3 e3 g3') },
  { name: 'silent_drum', timbre: 2, gain: 0.8, pat: s('~ ~ ~ ~') },
]

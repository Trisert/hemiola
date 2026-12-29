// Synthetic legacy v1 fixture: boundary clamping, pruning, and sub-frame duration.
// At 120 BPM, 1 cycle = 2.0 s, so durationSec = 2.0 covers exactly 1.0 cycle.
const title = 'Issue 40 Boundary'
const tempo = 120
const durationSec = 2

// Starts before t = 0 (-0.125 cycles = -0.25 s); converter clamps begin to 0.
const clampStart = note('c4 ~ ~ ~').early(0.125)

// Ends after durationSec (1.125 cycles = 2.25 s); converter clamps end to 1.0 cycle.
const clipEnd = note('~ ~ ~ g4').late(0.125)

// The onset at 1.0 is excluded; the previous cycle still contributes at 0.
const droppedEnd = note('~ e4').late(0.5)

// Very short event (0.000005 cycles = 0.00001 s ~= 0.48 frames); pack_events clamps to 1 frame.
const subFrame = note('c5').compress(0.5, 0.500005)

// Near-end event with deterministic humanization.
const humanizeEdge = note('~ ~ ~ a4')

// Zero-gain and rest-only tracks must emit no events.
const zeroGain = note('c3 d3')
const restOnly = note('~ ~ ~ ~')

const tracks = [
  { name: 'clamp_start', timbre: 0, gain: 0.35, pat: clampStart },
  { name: 'clip_end', timbre: 0, gain: 0.35, pat: clipEnd },
  { name: 'dropped_end', timbre: 0, gain: 0.35, pat: droppedEnd },
  { name: 'sub_frame', timbre: 1, gain: 0.4, pat: subFrame },
  { name: 'humanize_edge', timbre: 1, gain: 0.3, humanize: 0.05, pat: humanizeEdge },
  { name: 'zero_gain', timbre: 0, gain: 0, pat: zeroGain },
  { name: 'rest_only', timbre: 0, gain: 0.5, pat: restOnly },
]

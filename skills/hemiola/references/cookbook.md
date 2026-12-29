# Hemiola Cookbook

Copy-ready templates for the headless native engine (`ProjectIR` + `nativePatternVersion: 1`). Always validate with `hem check <file> --strict`, render with `hem render`, and verify dramatic arc with `hem analyze <file> --sections 5`.

## 1. Orchestral / Cinematic (wide L/R stage + dynamic automation)

```js
const proj = daw.project({ title: 'Canyon Sunset', tempo: 84, bars: 16 })

proj.send('hall', { type: 'reverb', decay: 3.2, wet: 0.3 })
proj.bus('orch', { gainDb: -1.0, insert: { comp: { threshDb: -12, ratio: 2.5 } } })

// Spread instruments L/R so stereoCorrelation stays around 0.5-0.8 instead of mono-center.
proj.channel('cello',   { preset: 'chamber_strings', bus: 'orch', pan: -0.45, gainDb: -5, sends: { hall: 0.5 } })
proj.channel('violins', { preset: 'chamber_strings', bus: 'orch', pan: -0.25, gainDb: -4, sends: { hall: 0.45 } })
proj.channel('horn',    { preset: 'forest_horn',     bus: 'orch', pan:  0.20, gainDb: -3, sends: { hall: 0.45 } })
proj.channel('flute',   { preset: 'wood_flute',      bus: 'orch', pan:  0.35, gainDb: -5, sends: { hall: 0.5 } })
proj.channel('harp',    { preset: 'concert_harp',    bus: 'orch', pan:  0.50, gainDb: -6, sends: { hall: 0.55 } })
proj.channel('pizz',    { preset: 'string_bass',     bus: 'orch', pan: -0.10, gainDb: -4, sends: { hall: 0.25 } })

// Keep note beats local to each pattern: 0 <= beat < bars * 4.
// Keep expanded gain vel * 10^(clipGainDb/20) * (accent ? 1.25 : 1) <= 1.25.
const drone = proj.pattern('drone', { bars: 4 }).notes('cello', [
  { beat: 0, dur: 16, note: 'd2', vel: 0.55 },
])
const gallop = proj.pattern('gallop', { bars: 1 }).notes('pizz', [
  { beat: 0.0, dur: 0.4, note: 'd2', vel: 0.85 },
  { beat: 1.0, dur: 0.25, note: 'a2', vel: 0.6 },
  { beat: 1.5, dur: 0.25, note: 'a2', vel: 0.65 },
  { beat: 2.0, dur: 0.4, note: 'd2', vel: 0.85 },
  { beat: 3.0, dur: 0.25, note: 'a2', vel: 0.6 },
  { beat: 3.5, dur: 0.25, note: 'f2', vel: 0.65 },
])
const theme = proj.pattern('theme', { bars: 4 }).notes('horn', [
  { beat: 0, dur: 3.5, note: 'd4', vel: 0.8 },
  { beat: 4, dur: 3.5, note: 'a4', vel: 0.9 },
  { beat: 8, dur: 2.0, note: 'f4', vel: 0.85 },
  { beat: 10, dur: 2.0, note: 'e4', vel: 0.75 },
  { beat: 12, dur: 4.0, note: 'd4', vel: 0.7 },
])

proj.clip(drone,  { bar: 0, repeat: 4 })
proj.clip(gallop, { bar: 4, repeat: 8 })
proj.clip(theme,  { bar: 4, repeat: 2 })

// Use bus automation for smooth crescendos/decrescendos instead of flat steps.
proj.automate('orch.gainDb', [
  { bar: 0,  val: -6 },
  { bar: 4,  val: -2, curve: 'linear' },
  { bar: 10, val:  1, curve: 'linear' },
  { bar: 15, val: -9, curve: 'linear' },
])
```

## 2. Native Pattern AST (`pattern.native`)

Zero JS callbacks, exact rational timing, deterministic `pick`:

```js
const proj = daw.project({ title: 'Native Motif', tempo: 112, bars: 4 })
proj.channel('lead', { preset: 'lead', pan: 0.15, gainDb: -6 })
proj.channel('kick', { preset: 'kick', gainDb: -3 })

const groove = proj.pattern('groove', { bars: 2 }).native({
  kind: 'stack',
  items: [
    { kind: 'seq', items: [
      { kind: 'atom', ch: 'kick' },
      { kind: 'rest' },
      { kind: 'atom', ch: 'kick' },
      { kind: 'rest' },
    ]},
    { kind: 'every', period: 2, offset: 1, transform: { op: 'rev' }, body: {
      kind: 'seq',
      items: [
        { kind: 'atom', ch: 'lead', note: 'd4', vel: 0.8, seed: 11 },
        { kind: 'atom', ch: 'lead', note: 'f4', vel: 0.75, seed: 22 },
        { kind: 'atom', ch: 'lead', note: 'a4', vel: 0.85, seed: 33 },
        { kind: 'rest' },
      ],
    }},
  ],
})
proj.clip(groove, { bar: 0, repeat: 2 })
```

## 3. Electronic groove (bus + cutoff automation)

```js
const proj = daw.project({ title: 'Pulse', tempo: 124, bars: 8, swing: 0.08 })
proj.bus('drums', { gainDb: -1.5, insert: { comp: { threshDb: -10, ratio: 3 } } })
proj.channel('kick', { preset: 'kick', bus: 'drums', gainDb: -2 })
proj.channel('hat',  { preset: 'hat',  bus: 'drums', pan: 0.2, gainDb: -8 })
proj.channel('bass', { preset: 'acid_bass', pan: -0.1, gainDb: -5, cutoff: 450 })

proj.pattern('k', { bars: 1 }).steps('kick', 'x...x...x...x...')
proj.pattern('h', { bars: 1 }).steps('hat',  '..x...x...x...x.')
proj.pattern('b', { bars: 1 }).notes('bass', [
  { beat: 0, dur: 0.5, note: 'c2', vel: 0.9 },
  { beat: 1, dur: 0.5, note: 'c2', vel: 0.7 },
  { beat: 2, dur: 0.5, note: 'eb2', vel: 0.85 },
  { beat: 3, dur: 0.5, note: 'g2', vel: 0.8 },
])
proj.clip('k', { bar: 0, repeat: 8 })
proj.clip('h', { bar: 0, repeat: 8 })
proj.clip('b', { bar: 0, repeat: 8 })
proj.automate('bass.cutoff', [{ bar: 0, val: 450 }, { bar: 8, val: 2400, curve: 'exp' }])
```

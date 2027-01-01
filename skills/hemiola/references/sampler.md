# PCM16 sampling (native DSP 2.3)

## Embedded acoustic instruments (2.3.1)

Use the preset name directly, for example `p.channel('keys',{preset:'studio_upright',sampleRelease:0.45,gainDb:-7})`. No sample directory or download is required. `instrument_list` identifies these entries with `kind:"acoustic"`. `sampleAttack` and `sampleRelease` control the sampler envelope in seconds. Use `tune` in semitones.

| Preset | Playing technique |
|---|---|
| `studio_upright` | Upright piano, three recorded dynamics (thresholds 0.49 and 0.79) |
| `concert_harp` | Finger-plucked harp |
| `chamber_strings` | Sustained cellos and violins with vibrato |
| `string_bass` | Pizzicato double bass, two alternating takes per key zone |
| `silver_glock` | Struck metal bars, best in the upper register |
| `forest_horn` | Sustained French horn |
| `wood_flute` | Solo flute with vibrato |

These are finite recordings. Long notes may finish before note-off. Use the native renderer for auditioning.

## Custom samples

Use `engine_info` to discover `sampleRoot`. Place only authorized WAVs there, in a directory you control. The default is `~/.local/share/hemiola/samples`. Set `HEMIOLA_SAMPLES` to an absolute path for both MCP and its daemon to override it. Use relative filenames without symlinks or `..`.

```js
// @hemiola 2
const p = daw.project({title:'Sample check',tempo:120,bars:1})
p.channel('keys', {
  preset:'epiano', gainDb:-9,
  sampler:{gain:0.8, synthMix:0.15, attack:0.002, release:0.05, zones:[
    {file:'low.wav',root:48,high:59},
    {file:'high.wav',root:72,low:60,start:120,end:4800,loop:true,reverse:true}
  ]}
})
p.pattern('probe',{bars:1}).notes('keys',[{beat:0,dur:1,note:'c4',vel:0.7}])
p.clip('probe',{bar:0})
```

`low` and `high` are inclusive MIDI keys (default 0–127). First match wins; gaps produce no sample. `root` defaults to 60. `start` and exclusive `end` are source frames; the default is the entire file. Loops repeat the selected slice until note-off plus release. Pitch uses linear interpolation and changes playback speed. `tune` is in semitones. `sampler.gain` (0–2) scales PCM; `synthMix` (0–1, default 0) adds the channel synth. Sample attack and release are in seconds (0–10); channel ADSR controls the synth. Both feed the same Blood mixer.

Use `song_validate` with `strict:true`, then `song_script`, `song_render`, `song_analyze`. A source snapshot references external files; changing them changes the next render. `hem pack` embeds rendered sample audio, so protect and license the packed file accordingly. Native rendering is authoritative; browser preview uses the older bridge.

Set `minVelocity` / `maxVelocity` (inclusive 0–1) on a zone to select a recording by note intensity. The first matching zone wins. Matching zones with the same positive `roundRobin` group alternate per MIDI key and channel. For `loop:true`, `loopStart` is a frame offset from the beginning of the slice in playback order: the attack plays once. `pingPong:true` alternates direction without repeating the endpoints.

Limits: mono or stereo PCM16 WAV, 8–192 kHz, 16 MiB per file. Stereo is averaged before pan. Up to 96 zones per channel, 16 million decoded source frames and 32 million output frames summed across sampled channels, 64 million playback iterations per plan.

## SoundFont 2 (native 2.4)

Place trusted uncompressed `.sf2` files under `engine_info.sampleRoot`. Discover zero-based addresses with `soundfont_list {"file":"Chamber.sf2"}`. For example:

```js
p.channel('keys',{sampler:{sf2:'Chamber.sf2',bank:1,program:0,gain:1},pan:-0.2})
```

Use a relative path, bank 0–128 (128 percussion), program 0–127, gain 0–8. Unknown combinations fail. Use a separate channel for each patch. RustySynth renders dry at 48 kHz, with 64 voices per channel and 16-frame blocks; pitches round to MIDI keys. Stereo patches fold to mono before Blood pan and effects. The project limit is 256 MiB of unique fonts plus the shared sample plane limits above. Use trusted banks only; parsing is in-process. No SF3.

From the repository, `bun scripts/export-sf2.mjs ~/.local/share/hemiola/samples/Chamber.sf2` creates a portable CC0 example without overwriting an existing file. Bank 0 has the seven embedded instruments (first take only); bank 1 layers piano/glock and strings/horn. Bun is only needed to export the example.

## Channel expression (native 2.5, v2 projects)

```js
p.channel('wind', {preset:'wood_flute', expression:{
  articulation:'legato', phraseBeats:8, arc:0.18, breathMs:140,
  vibratoCents:12, vibratoHz:5.2, vibratoDelayMs:190
}})
```

All settings are opt-in. Natural preserves durations. `staccato` uses 48% gate, `tenuto` 106%, `marcato` 80% with 14% extra velocity. `legato` extends gates to overlap by 10 ms if the next attack is within 100 ms of release. Attacks within 25 ms form a chord. These are performance adjustments, not recorded transitions.

`phraseBeats` (1–128, default 8) measures phrases from beat zero. `arc` (0–0.6) scales attack velocity from 1−arc at the edges to 1+arc at the center. `breathMs` (0–500) shortens the last gate before a new phrase, retaining at least 35% of the inter-onset interval when creating space. Release tails may continue. Both default to zero.

Vibrato modulates the sampled plane as a whole (embedded, WAV or SF2), before Blood mixing. Depth 0–60 cents (default 0), rate 2–9 Hz (5.3), delay 0–1000 ms (180). Each attack retriggers the envelope. For independent voices use separate channels. Synth-only channels support gate and dynamics, but reject nonzero vibrato depth.

## SFZ and convolution (native 2.6)

```js
p.channel('reeds', {
  sampler:{sfz:'Winter26/ClarinetSus.sfz',gain:0.92,release:0.23},
  convolution:{ir:'Winter26/SmallHall.wav',mix:0.19}
})
```

Install the optional Winter26 directory under `engine_info.sampleRoot` or use your own files. Blood 0.0.30 parses self-contained SFZ maps (UTF-8, max 256 KiB, 1–96 regions); WAVs are relative to the map. Only key center/ranges, velocity ranges, volume and simple complete round-robin sequences are mapped to Hemiola zones. End `default_path` with a directory separator: without a trailing separator Blood concatenates `default_path` literally to the following filename, without adding a `/` automatically. No includes. Unsupported opcodes can be ignored; embedded envelopes, loops, CC and simultaneous layered regions are not reproduced. Use standard PCM16 WAV and trusted files. SFZ uses the first matching region or rotates through matching equal-length sequences ordered by position. The SFZ file must remain available when rendering.

Convolution works on the sampled component (WAV, SFZ, SF2 or embedded), after vibrato and before pan, sends and inserts. IR: sample-root-relative 48 kHz PCM16 WAV, downmixed to mono, max 96,000 frames. Cost cap per channel: project frames × ceil(IR frames / 1024) ≤ 400 million. `mix` 0–1 (default 0.2) is linear wet fraction. Allow room in the arrangement for tails; project duration is unchanged. Check levels after loading each IR.

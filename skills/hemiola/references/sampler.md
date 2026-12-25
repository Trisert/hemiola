# PCM16 sampling (native DSP 2.3)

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

Limits: mono or stereo PCM16 WAV, 8–192 kHz, 16 MiB per file. Stereo is averaged before pan. Up to 32 zones per channel, 16 million decoded source frames and 16 million output frames summed across sampled channels, 64 million playback iterations per plan.

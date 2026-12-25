# SfzPlayer cost probe (Linux)

Standalone prototype. Does not change the production sampler. Run in this directory with Blood 0.0.23 on PATH:

```sh
blood pkg fetch && blood check
blood build sfz_player.main --emit cdylib -o player.so --frozen
cc -O2 bench.c -o bench -ldl -lm
./bench ./player.so
```

One 48,001-frame stereo output per call. Each timing averages eight calls including SFZ parsing, converting a 48,000-frame mono buffer to two channels, player construction and rendering. Pan is set to −0.5. Output must be finite and louder on the left. Compare 128/512/2048 frames for block sensitivity. The source is a test tone, with no effects, no sustain loops and only one note. This checks stereo panning, not stereo input or full-project parity. Do not extrapolate directly to multi-voice performance.

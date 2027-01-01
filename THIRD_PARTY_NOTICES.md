# Third-party notices

Hemiola is licensed under **AGPL-3.0-or-later** (see `LICENSE`).

## Acoustic recordings — VSCO 2 Community Edition (CC0 1.0)

The embedded sample bank uses individual notes from [VS Chamber Orchestra:
Community Edition](https://github.com/sgossner/VSCO-2-CE/tree/440300901dfe9275fd84e0b7763af1f8443ae62e)
by Versilian Studios. Recorded by Sam Gossner and Simon Dalzell; sample
cutting by Elan Hickler/Soundemote. [CC0 dedication](https://creativecommons.org/publicdomain/zero/1.0/).
The notes were downmixed, resampled, trimmed, filtered, faded and gain matched.
See `rust/acoustic/SOURCES.txt` for original paths and object IDs.

## Strudel (AGPL-3.0-or-later)

The following directories contain code derived from / vendored from Strudel
(https://codeberg.org/uzu/strudel, commit `1c576c5`, packages `@strudel/pattern`,
`@strudel/mini`, and `@strudel/core/controls.mjs`, with a PsychoScript compatibility
patch to the generated mini-notation parser):

- `runtime/vendor/strudel/`
- `runtime/src/guest-entry.js`, `runtime/src/strudel-guest-source.js`, `runtime/song-runtime.js`
- `spikes/mini-ps/mini-ps.bundle.js` (bundled from `runtime/vendor/strudel/`)

Strudel is Copyright (C) Strudel contributors and licensed under the GNU Affero
General Public License v3.0 or later. See the headers in the vendored files.

## Fonts (SIL Open Font License 1.1)

`web/assets/fonts/InterVariable.ttf` (Inter) and
`web/assets/fonts/IBMPlexMono-*.ttf` (IBM Plex Mono) are distributed under the
SIL Open Font License 1.1, sourced from the Rune / OpenCode theme assets
(https://github.com/anomalyco/rune, MIT).

## Other tools

- **PsychoScript** (https://github.com/anomalyco/psychoscript) — MIT, JavaScript dependency `psychoscript`.
- **Blood** (https://github.com/anomalyco/blood), release **v0.0.23**
  (commit `f3fc22cb0beab5bef698feaf274a7d472deb61af`) — MIT. Used as the
  compiler and its `pkg/audio` package is compiled into the native engine
  cdylib and WebAssembly engine. The full MIT permission notice follows.

  Copyright (c) 2026 Anomaly

  Permission is hereby granted, free of charge, to any person obtaining a copy
  of this software and associated documentation files (the "Software"), to deal
  in the Software without restriction, including without limitation the rights
  to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
  copies of the Software, and to permit persons to whom the Software is
  furnished to do so, subject to the following conditions:

  The above copyright notice and this permission notice shall be included in all
  copies or substantial portions of the Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
  IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
  FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
  AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
  LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
  OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
  SOFTWARE.
- **fraction.js** — MIT, JavaScript dependency.

## RustySynth 1.3.8 (MIT)

SoundFont synthesis uses https://github.com/sinshu/rustysynth.

MIT License

MeltySynth:
Copyright (C) 2021 Nobuaki Tanaka

RustySynth:
Copyright (C) 2022 Nobuaki Tanaka

Permission is hereby granted, free of charge, to any person obtaining a copy of
this software and associated documentation files (the "Software"), to deal in
the Software without restriction, including without limitation the rights to
use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies
of the Software, and to permit persons to whom the Software is furnished to do
so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## BLAKE3

The native render cache uses the BLAKE3 Rust crate (https://github.com/BLAKE3-team/BLAKE3), under its CC0-1.0 option.

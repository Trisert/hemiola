# Third-party notices

Hemiola is licensed under **AGPL-3.0-or-later** (see `LICENSE`).

## Strudel (AGPL-3.0-or-later)

The following directories contain code derived from / vendored from Strudel
(https://codeberg.org/uzu/strudel, commit `1c576c5`, packages `@strudel/pattern`,
`@strudel/mini`, and `@strudel/core/controls.mjs`, with a PsychoScript compatibility
patch to the generated mini-notation parser):

- `runtime/vendor/strudel/`
- `runtime/src/guest-entry.js`, `runtime/src/strudel-guest-source.js`, `runtime/song-runtime.js`
- `spikes/mini-ps/vendor/`

Strudel is Copyright (C) Strudel contributors and licensed under the GNU Affero
General Public License v3.0 or later. See the headers in the vendored files.

## Fonts (SIL Open Font License 1.1)

`web/assets/fonts/InterVariable.ttf` (Inter) and
`web/assets/fonts/IBMPlexMono-*.ttf` (IBM Plex Mono) are distributed under the
SIL Open Font License 1.1, sourced from the Rune / OpenCode theme assets
(https://github.com/anomalyco/rune, MIT).

## Other tools

- **PsychoScript** (https://github.com/anomalyco/psychoscript) — MIT, npm dependency `psychoscript`.
- **Blood** (https://github.com/anomalyco/blood) — MIT, used as compiler and `pkg/audio` package.
- **fraction.js** — MIT, npm dependency.

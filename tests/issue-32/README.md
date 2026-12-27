# Issue #32 regression test

Verifies that Studio indicates mono browser preview and unsupported native DSP features before playback using the existing `/api/studio` payload (`ir` and `capabilities`).

## Run (Bun only)

```sh
PATH="$HOME/.cache/hem-bun150:$HOME/.local/bin:/usr/bin:/bin" \
TMPDIR="$(mktemp -d ~/.cache/iv.XXXXXX)" \
bun test tests/issue-32/preview-notice.test.mjs
```

## Covered checks

- Local and legacy v1 sessions show `MONO` / `preview: mono` without false warnings.
- Minimal v2 IR with bridge-compatible synths/params and default `master` stays clean.
- Native DSP features skipped by `rust/src/bridge.rs` (pan, sends, buses, automation, master DSP, channel mute/solo, instruments, extra channel params, non-v1 synths/presets) are reported distinctly.
- `capabilities.ignored` from the existing native `session.studio` API is surfaced separately.
- `encodeWav` outputs 1-channel mono 48 kHz PCM matching the UI label.
- `web/index.html`, `web/app.js`, and `web/style.css` wire `#previewBadge`, `#previewChip`, and `#previewNotice` before playback using `.textContent`.

## Manual Chromium check

Start `hem serve`, open Studio locally and with `?session=default` on a v2 project (for example `examples/v2-headless.js`), and verify before pressing Play:

- Topbar shows `MONO · LIMITED` (or `MONO` when no native-only/ignored features are present) and status bar shows `preview: mono · ...`.
- Shared `#sessionPanel` displays the `#previewNotice` breakdown (including `Ignored by native engine:` when `capabilities.ignored` is non-empty).
- Tooltips and layout remain compact at 1040 px and 1440 px widths.

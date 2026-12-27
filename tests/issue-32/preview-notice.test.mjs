import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { previewNotice } from '../../web/session.js';
import { encodeWav, SR } from '../../web/engine.js';

const root = path.resolve(import.meta.dir, '../..');

describe('Studio previewNotice (Issue #32)', () => {
  test('local and legacy v1 sessions indicate mono preview without false warnings', () => {
    const info = previewNotice(null, null);
    expect(info.mono).toBe(true);
    expect(info.unsupported).toBe(false);
    expect(info.previewOnly).toEqual([]);
    expect(info.nativeIgnored).toEqual([]);
    expect(info.badgeText).toBe('MONO');
    expect(info.chipText).toBe('preview: mono');
    expect(info.detailText).toContain('48 kHz mono');
  });

  test('minimal v2 IR with bridge-compatible features stays clean', () => {
    const ir = {
      irVersion: 1,
      meta: { title: 'Minimal', tempo: 120, timeSig: [4, 4], bars: 2, durationSec: 4 },
      mixer: {
        master: { gainDb: 0, ceilingDb: -1 },
        sends: [],
        buses: [],
      },
      channels: [
        {
          id: 'lead',
          synth: 'fm',
          gainDb: -3,
          pan: 0,
          sends: { verb: 0 },
          params: {
            attack: 0.01,
            decay: 0.4,
            sustain: 0.5,
            release: 0.3,
            cutoff: 2400,
            delay: 0.25,
            delayFeedback: 0.3,
            delayMix: 0.2,
            resonance: null,
          },
        },
        { id: 'kick', synth: 'kick', gainDb: 0, pan: 0, sends: {} },
      ],
      patterns: {},
      playlist: [],
      automation: [],
    };
    const caps = { format: 'HMP2', version: 1, ignored: [] };
    const info = previewNotice(ir, caps);
    expect(info.mono).toBe(true);
    expect(info.unsupported).toBe(false);
    expect(info.previewOnly).toEqual([]);
    expect(info.nativeIgnored).toEqual([]);
    expect(info.formatLabel).toBe('HMP2 v1');
    expect(info.detailText).toContain('HMP2 v1');
    expect(info.badgeText).toBe('MONO');
  });

  test('flags native DSP features omitted from the browser mono bridge', () => {
    const ir = {
      irVersion: 1,
      mixer: {
        master: { gainDb: -1, ceilingDb: -0.3, bypassComp: true, comp: { threshDb: -10 }, fade: { outSec: 1 } },
        sends: [{ id: 'verb', type: 'reverb', params: {} }],
        buses: [{ id: 'drums', gainDb: -1.5, pan: 0.2, insert: { comp: { ratio: 3 } } }],
      },
      instruments: { mySampler: { type: 'sample' } },
      channels: [
        {
          id: 'pad',
          preset: 'fm_warm_pad',
          bus: 'drums',
          pan: -0.5,
          mute: true,
          sends: { verb: 0.4 },
          params: { cutoff: 2000, resonance: 0.6, drive: 0.3, sampler: { path: 'a.wav' } },
        },
        {
          id: 'lead',
          synth: 'pluck',
          solo: true,
          params: { expression: { legato: true }, convolution: { ir: 'room.wav' } },
        },
      ],
      automation: [{ target: 'pad.cutoff', points: [{ bar: 0, val: 900 }] }],
    };
    const caps = { format: 'HMP2', version: 2, ignored: ['channels.lead.params.unknown'] };
    const info = previewNotice(ir, caps);
    expect(info.mono).toBe(true);
    expect(info.unsupported).toBe(true);
    expect(info.formatLabel).toBe('HMP2 v2');
    expect(info.badgeText).toBe('MONO · LIMITED');
    expect(info.chipText.startsWith('preview: mono · ')).toBe(true);
    expect(info.previewOnly).toEqual(
      expect.arrayContaining(['pan', 'sends', 'buses', 'automation', 'master', 'mute/solo', 'instruments', 'params', 'synths']),
    );
    expect(info.nativeIgnored).toEqual(['channels.lead.params.unknown']);
    expect(info.detailText).toContain('HMP2 v2');
    expect(info.detailText).toContain('Not in browser preview:');
    expect(info.detailText).toContain('Ignored by native engine: channels.lead.params.unknown.');
    expect(info.detailText).toContain('resonance');
    expect(info.detailText).toContain('fm_warm_pad');
  });

  test('flags native capabilities.ignored even when previewOnly is empty', () => {
    const info = previewNotice(null, { format: 'HMP2', version: 1, ignored: ['mixer.sends.bad', '  '] });
    expect(info.unsupported).toBe(true);
    expect(info.previewOnly).toEqual([]);
    expect(info.nativeIgnored).toEqual(['mixer.sends.bad']);
    expect(info.badgeText).toBe('MONO · LIMITED');
    expect(info.chipText).toBe('preview: mono · 1 ignored');
    expect(info.detailText).toContain('Ignored by native engine: mixer.sends.bad.');
  });

  test('browser WAV export remains 1-channel mono at 48 kHz', async () => {
    const blob = encodeWav(new Float32Array(SR / 10), SR);
    const dv = new DataView(await blob.slice(0, 44).arrayBuffer());
    expect(dv.getUint16(22, true)).toBe(1);
    expect(dv.getUint32(24, true)).toBe(SR);
  });

  test('Studio markup, CSS, and app wiring expose indicators before playback', () => {
    const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8');
    const app = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
    const css = fs.readFileSync(path.join(root, 'web/style.css'), 'utf8');

    for (const id of ['previewBadge', 'previewChip', 'previewNotice']) {
      expect(html).toContain(`id="${id}"`);
      expect(app).toContain(id);
    }
    expect(html).toContain('preview: mono');
    expect(html).toContain('>MONO</span>');
    expect(app).toContain('Live.previewNotice(ir, caps)');
    expect(app).toContain('updatePreviewUI();');
    expect(app).not.toContain('previewNotice.innerHTML');
    expect(css).toContain('.preview-badge');
    expect(css).toContain('.preview-notice');
  });
});

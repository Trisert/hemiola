// Deterministic synthetic audio fixtures for issue #10 (HSP1 bass window & predictive tracker evaluation).
// Generates 24 kHz stereo PCM16 WAV files matching scripts/analyze-partials.mjs internal sample rate
// so ground-truth pitch and transient timing are unaffected by resampling filter ringing.
import { writeFileSync } from 'node:fs';

export const SR = 24000;
export const HOP = 240;
const TAU = 2 * Math.PI;

export function writeWavStereo16(path, left, right) {
  const n = left.length;
  const dataBytes = n * 4;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(2, 22); // stereo
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  let off = 44;
  for (let i = 0; i < n; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    buf.writeInt16LE(Math.round(l * 32767), off);
    buf.writeInt16LE(Math.round(r * 32767), off + 2);
    off += 4;
  }
  writeFileSync(path, buf);
}

function fadeWindow(t, dur, fade = 0.005) {
  if (t < 0 || t >= dur) return 0;
  if (t < fade) return 0.5 - 0.5 * Math.cos(Math.PI * t / fade);
  if (t > dur - fade) return 0.5 - 0.5 * Math.cos(Math.PI * (dur - t) / fade);
  return 1;
}

function synthKick(frames, hits) {
  const out = new Float64Array(frames);
  for (const hit of hits) {
    const start = Math.round(hit.onset * SR);
    let phase = 0;
    for (let i = start; i < frames; i++) {
      const t = (i - start) / SR;
      if (hit.maxDur && t > hit.maxDur) break;
      const freq = hit.f1 + (hit.f0 - hit.f1) * Math.exp(-t / hit.tauF);
      const amp = hit.amp * Math.exp(-t / hit.tauA);
      let s = amp * Math.sin(TAU * phase);
      if (hit.clickAmp) {
        s += hit.clickAmp * Math.exp(-t / (hit.clickTau || 0.002)) * Math.sin(TAU * (hit.clickFreq || 2400) * t);
      }
      out[i] += s;
      phase += freq / SR;
    }
  }
  return out;
}

function synthTone(frames, freqs, amp, fade = 0.005, start = 0, end = frames / SR) {
  const out = new Float64Array(frames);
  const dur = end - start;
  for (let i = 0; i < frames; i++) {
    const t = i / SR - start;
    const w = fadeWindow(t, dur, fade);
    if (w === 0) continue;
    let s = 0;
    for (const f of freqs) s += Math.sin(TAU * f * t);
    out[i] = amp * w * s;
  }
  return out;
}

export function buildFixtures() {
  const fixtures = [];

  // 1. Classic synthetic kick (matches spectral.rs test curve with 50 ms pre-roll)
  {
    const dur = 0.60, frames = Math.round(dur * SR);
    const hit = { onset: 0.05, f0: 180, f1: 45, tauF: 0.05, tauA: 0.14, amp: 0.8 };
    const x = synthKick(frames, [hit]);
    fixtures.push({
      id: 'kick_classic',
      kind: 'kick',
      duration: dur,
      frames,
      left: x,
      right: x,
      onsets: [0.05],
      glideBand: [35, 225],
      evalWindow: [0.06, 0.25],
      trueFreq: (t) => (t < 0.05 ? null : 45 + (180 - 45) * Math.exp(-(t - 0.05) / 0.05)),
      trueAmp: (t) => (t < 0.05 ? 0 : 0.8 * Math.exp(-(t - 0.05) / 0.14)),
    });
  }

  // 2. Fast club/808 kick with sharp click transient
  {
    const dur = 0.60, frames = Math.round(dur * SR);
    const hit = { onset: 0.05, f0: 220, f1: 42, tauF: 0.025, tauA: 0.18, amp: 0.82, clickAmp: 0.25, clickFreq: 2400, clickTau: 0.002 };
    const x = synthKick(frames, [hit]);
    fixtures.push({
      id: 'kick_fast',
      kind: 'kick',
      duration: dur,
      frames,
      left: x,
      right: x,
      onsets: [0.05],
      glideBand: [35, 250],
      evalWindow: [0.06, 0.22],
      trueFreq: (t) => (t < 0.05 ? null : 42 + (220 - 42) * Math.exp(-(t - 0.05) / 0.025)),
      trueAmp: (t) => (t < 0.05 ? 0 : 0.82 * Math.exp(-(t - 0.05) / 0.18)),
    });
  }

  // 3. Long sub kick drop
  {
    const dur = 0.80, frames = Math.round(dur * SR);
    const hit = { onset: 0.05, f0: 150, f1: 38, tauF: 0.09, tauA: 0.35, amp: 0.82 };
    const x = synthKick(frames, [hit]);
    fixtures.push({
      id: 'kick_sub_long',
      kind: 'kick',
      duration: dur,
      frames,
      left: x,
      right: x,
      onsets: [0.05],
      glideBand: [30, 180],
      evalWindow: [0.06, 0.38],
      trueFreq: (t) => (t < 0.05 ? null : 38 + (150 - 38) * Math.exp(-(t - 0.05) / 0.09)),
      trueAmp: (t) => (t < 0.05 ? 0 : 0.82 * Math.exp(-(t - 0.05) / 0.35)),
    });
  }

  // 4. Multi-kick sequence (120 BPM, 4 varied glides)
  {
    const dur = 2.10, frames = Math.round(dur * SR);
    const hits = [
      { onset: 0.05, maxDur: 0.48, f0: 190, f1: 48, tauF: 0.045, tauA: 0.14, amp: 0.8 },
      { onset: 0.55, maxDur: 0.48, f0: 160, f1: 42, tauF: 0.035, tauA: 0.16, amp: 0.8 },
      { onset: 1.05, maxDur: 0.48, f0: 220, f1: 50, tauF: 0.028, tauA: 0.12, amp: 0.8, clickAmp: 0.2, clickFreq: 2600, clickTau: 0.002 },
      { onset: 1.55, maxDur: 0.48, f0: 175, f1: 45, tauF: 0.055, tauA: 0.15, amp: 0.8 },
    ];
    const x = synthKick(frames, hits);
    fixtures.push({
      id: 'kick_multi',
      kind: 'kick',
      duration: dur,
      frames,
      left: x,
      right: x,
      onsets: hits.map((h) => h.onset),
      glideBand: [35, 250],
      evalWindow: [0.06, 2.00],
      hits,
      trueFreq: (t) => {
        for (const h of hits) {
          if (t >= h.onset && t < h.onset + 0.25) {
            return h.f1 + (h.f0 - h.f1) * Math.exp(-(t - h.onset) / h.tauF);
          }
        }
        return null;
      },
      trueAmp: (t) => {
        for (const h of hits) {
          if (t >= h.onset && t < h.onset + h.maxDur) {
            return h.amp * Math.exp(-(t - h.onset) / h.tauA);
          }
        }
        return 0;
      },
    });
  }

  // 5. Steady bass tone 55 Hz
  {
    const dur = 1.0, frames = Math.round(dur * SR);
    const x = synthTone(frames, [55], 0.6);
    fixtures.push({
      id: 'tone_55',
      kind: 'tone',
      duration: dur,
      frames,
      left: x,
      right: x,
      onsets: [0.0],
      trueFreqs: [55],
      evalWindow: [0.08, 0.92],
    });
  }

  // 6. Steady bass tone 110 Hz
  {
    const dur = 1.0, frames = Math.round(dur * SR);
    const x = synthTone(frames, [110], 0.6);
    fixtures.push({
      id: 'tone_110',
      kind: 'tone',
      duration: dur,
      frames,
      left: x,
      right: x,
      onsets: [0.0],
      trueFreqs: [110],
      evalWindow: [0.08, 0.92],
    });
  }

  // 7. Steady mid tone 440 Hz (control: unaffected by bass window)
  {
    const dur = 1.0, frames = Math.round(dur * SR);
    const x = synthTone(frames, [440], 0.6);
    fixtures.push({
      id: 'tone_440',
      kind: 'tone',
      duration: dur,
      frames,
      left: x,
      right: x,
      onsets: [0.0],
      trueFreqs: [440],
      evalWindow: [0.08, 0.92],
    });
  }

  // 8. Steady bass chord (55 + 73.416 + 110 + 220 Hz): exposes bass window frequency resolution!
  {
    const dur = 1.0, frames = Math.round(dur * SR);
    const freqs = [55, 73.416, 110, 220];
    const x = synthTone(frames, freqs, 0.2);
    fixtures.push({
      id: 'tone_bass_chord',
      kind: 'chord',
      duration: dur,
      frames,
      left: x,
      right: x,
      onsets: [0.0],
      trueFreqs: freqs,
      evalWindow: [0.08, 0.92],
    });
  }

  // 9. Bass vibrato (110 Hz +/- 3 Hz at 5 Hz)
  {
    const dur = 1.0, frames = Math.round(dur * SR);
    const x = new Float64Array(frames);
    let phase = 0;
    for (let i = 0; i < frames; i++) {
      const t = i / SR;
      const w = fadeWindow(t, dur, 0.005);
      const f = 110 + 3 * Math.sin(TAU * 5 * t);
      x[i] = 0.6 * w * Math.sin(TAU * phase);
      phase += f / SR;
    }
    fixtures.push({
      id: 'tone_vibrato',
      kind: 'tone',
      duration: dur,
      frames,
      left: x,
      right: x,
      onsets: [0.0],
      trueFreqs: [110],
      trueFreq: (t) => 110 + 3 * Math.sin(TAU * 5 * t),
      evalWindow: [0.08, 0.92],
    });
  }

  // 10. Discrete bass step jump (65 Hz -> 98 Hz at 0.35 s): false-link control
  {
    const dur = 0.70, frames = Math.round(dur * SR);
    const a = synthTone(frames, [65], 0.6, 0.002, 0.05, 0.35);
    const b = synthTone(frames, [98], 0.6, 0.002, 0.35, 0.65);
    const x = new Float64Array(frames);
    for (let i = 0; i < frames; i++) x[i] = a[i] + b[i];
    fixtures.push({
      id: 'step_bass',
      kind: 'step',
      duration: dur,
      frames,
      left: x,
      right: x,
      onsets: [0.05, 0.35],
      stepTime: 0.35,
      fBefore: 65,
      fAfter: 98,
      evalWindow: [0.06, 0.64],
    });
  }

  // 11. Pure close bass pair (55 + 73.416 Hz, no upper tones): strict resolution control
  {
    const dur = 1.0, frames = Math.round(dur * SR);
    const freqs = [55, 73.416];
    const x = synthTone(frames, freqs, 0.3);
    fixtures.push({
      id: 'pair_55_73',
      kind: 'chord',
      extra: true,
      duration: dur,
      frames,
      left: x,
      right: x,
      onsets: [0.0],
      trueFreqs: freqs,
      evalWindow: [0.08, 0.92],
    });
  }

  // 12. Kick overlaid on steady 55 Hz bass: mixed-source control
  {
    const dur = 0.60, frames = Math.round(dur * SR);
    const kick = synthKick(frames, [{ onset: 0.05, f0: 180, f1: 45, tauF: 0.05, tauA: 0.14, amp: 0.6 }]);
    const bass = synthTone(frames, [55], 0.25);
    const x = new Float64Array(frames);
    for (let i = 0; i < frames; i++) x[i] = kick[i] + bass[i];
    fixtures.push({
      id: 'kick_plus_bass',
      kind: 'mix',
      extra: true,
      duration: dur,
      frames,
      left: x,
      right: x,
      onsets: [0.05],
      glideBand: [35, 225],
      evalWindow: [0.06, 0.25],
      trueFreq: (t) => (t < 0.05 ? null : 45 + (180 - 45) * Math.exp(-(t - 0.05) / 0.05)),
      trueAmp: (t) => (t < 0.05 ? 0 : 0.6 * Math.exp(-(t - 0.05) / 0.14)),
    });
  }

  // 13. Upward linear bass glide (55 -> 110 Hz over 0.40 s): direction-independence control
  {
    const dur = 0.60, frames = Math.round(dur * SR);
    const x = new Float64Array(frames);
    let phase = 0;
    for (let i = 0; i < frames; i++) {
      const t = i / SR;
      const w = fadeWindow(t - 0.05, 0.50, 0.005);
      const u = Math.max(0, Math.min(1, (t - 0.05) / 0.40));
      const f = 55 + 55 * u;
      x[i] = 0.6 * w * Math.sin(TAU * phase);
      phase += f / SR;
    }
    fixtures.push({
      id: 'bass_glide_up',
      kind: 'glide',
      extra: true,
      duration: dur,
      frames,
      left: x,
      right: x,
      onsets: [0.05],
      glideBand: [40, 140],
      evalWindow: [0.06, 0.46],
      trueFreq: (t) => (t < 0.05 || t > 0.55 ? null : 55 + 55 * Math.max(0, Math.min(1, (t - 0.05) / 0.40))),
      trueAmp: () => 0.6,
    });
  }

  return fixtures;
}

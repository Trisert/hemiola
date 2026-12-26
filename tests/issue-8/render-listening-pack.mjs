// Generates randomized blind A/B WAV pairs and a sealed manifest for issue #8.
// Usage: node tests/issue-8/render-listening-pack.mjs <out-dir> [--preset-mode synth|acoustic]
// Always write <out-dir> outside the repository (for example under ~/.cache/).

import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  buildVelocityPhrase,
  buildVelocityFlatPhrase,
  buildLegatoPhrase,
  buildLegatoNaturalPhrase,
  buildSustainPhrase,
  buildSustainDryPhrase,
  buildRepeatedPhrase,
  buildRepeatedFlatPhrase,
} from './phrases.mjs';

const args = process.argv.slice(2);
const outArg = args.find((a) => !a.startsWith('--'));
if (!outArg) {
  console.error('Usage: node tests/issue-8/render-listening-pack.mjs <out-dir> [--preset-mode synth|acoustic]');
  process.exit(2);
}

const modeIdx = args.indexOf('--preset-mode');
const presetMode = modeIdx >= 0 ? args[modeIdx + 1] : 'synth';
if (presetMode !== 'synth' && presetMode !== 'acoustic') {
  console.error('--preset-mode must be synth or acoustic');
  process.exit(2);
}

const outDir = resolve(outArg);
mkdirSync(outDir, { recursive: true });
const tmpBase = process.env.TMPDIR || join(homedir(), '.cache');
mkdirSync(tmpBase, { recursive: true });
const workDir = mkdtempSync(join(tmpBase, 'hem8-pack-'));
const hemBin = process.env.HEM_BIN || 'hem';
const env = {
  ...process.env,
  HEMIOLA_ROOT: process.env.HEMIOLA_ROOT || process.cwd(),
  HEMIOLA_SAMPLES: process.env.HEMIOLA_SAMPLES || join(workDir, 'samples'),
  SB_DAEMON_SOCK: process.env.SB_DAEMON_SOCK || join(workDir, 'd.sock'),
};
mkdirSync(env.HEMIOLA_SAMPLES, { recursive: true });

const presets = presetMode === 'acoustic'
  ? { vel: 'studio_upright', leg: 'wood_flute', sus: 'chamber_strings', rep: 'string_bass' }
  : { vel: 'epiano', leg: 'fm_lead', sus: 'warm_pad', rep: 'epiano' };

const pairs = [
  {
    id: 'velocity',
    question: 'Dynamic contour vs flat velocity',
    test: () => buildVelocityPhrase({ preset: presets.vel }),
    control: () => buildVelocityFlatPhrase({ preset: presets.vel }),
    preset: presets.vel,
  },
  {
    id: 'legato',
    question: 'Legato overlap + breath vs natural articulation',
    test: () => buildLegatoPhrase({ preset: presets.leg }),
    control: () => buildLegatoNaturalPhrase({ preset: presets.leg }),
    preset: presets.leg,
  },
  {
    id: 'sustain',
    question: 'Sustained overlapping ADSR + arc vs dry short release',
    test: () => buildSustainPhrase({ preset: presets.sus }),
    control: () => buildSustainDryPhrase({ preset: presets.sus }),
    preset: presets.sus,
  },
  {
    id: 'repeated_notes',
    question: 'Dynamic accented repeats vs flat velocity repeats',
    test: () => buildRepeatedPhrase({ preset: presets.rep }),
    control: () => buildRepeatedFlatPhrase({ preset: presets.rep }),
    preset: presets.rep,
  },
];

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

function renderOne(label, source) {
  const srcPath = join(workDir, `${label}.js`);
  const wavPath = join(outDir, `${label}.wav`);
  writeFileSync(srcPath, source);
  const report = JSON.parse(execFileSync(hemBin, ['render', srcPath, '--strict', '-o', wavPath], {
    encoding: 'utf8',
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  }));
  const analysis = JSON.parse(execFileSync(hemBin, ['analyze', wavPath], {
    encoding: 'utf8',
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  }));
  const wavBytes = readFileSync(wavPath);
  return { file: `${label}.wav`, sha256: sha256(wavBytes), render: report, analyze: analysis };
}

try {
  const blindSheet = [];
  const sealedKey = [];
  const order = pairs.map((p, i) => ({ p, i, sort: randomBytes(4).readUInt32LE(0) }))
    .sort((a, b) => a.sort - b.sort);

  for (let idx = 0; idx < order.length; idx++) {
    const { p } = order[idx];
    const token = randomBytes(3).toString('hex');
    const flip = (randomBytes(1)[0] & 1) === 1;
    const labelA = `pair-${idx + 1}-${token}-A`;
    const labelB = `pair-${idx + 1}-${token}-B`;
    const aRole = flip ? 'control' : 'test';
    const bRole = flip ? 'test' : 'control';
    const a = renderOne(labelA, aRole === 'test' ? p.test() : p.control());
    const b = renderOne(labelB, bRole === 'test' ? p.test() : p.control());

    blindSheet.push({
      trial: idx + 1,
      question: p.question,
      fileA: a.file,
      fileB: b.file,
      loudnessNote: 'Loudness-match A and B to the same integrated LUFS (or RMS within 0.5 dB) before listening.',
    });
    sealedKey.push({
      trial: idx + 1,
      id: p.id,
      preset: p.preset,
      A: { role: aRole, ...a },
      B: { role: bRole, ...b },
    });
  }

  writeFileSync(join(outDir, 'blind-sheet.json'), JSON.stringify({ presetMode, trials: blindSheet }, null, 2) + '\n');
  writeFileSync(join(outDir, 'sealed-key.json'), JSON.stringify({ presetMode, trials: sealedKey }, null, 2) + '\n');
  console.log(JSON.stringify({ outDir, presetMode, trials: blindSheet.length, blindSheet: 'blind-sheet.json', sealedKey: 'sealed-key.json' }));
} finally {
  rmSync(workDir, { recursive: true, force: true });
}

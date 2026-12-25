#!/usr/bin/env node
// Export Hemiola's CC0 acoustic bank (rust/acoustic/bank.json + voices.pcm)
// as a standard SoundFont 2.01 (.sf2) bank for rustysynth and other DAWs.
// Usage: node scripts/export-sf2.mjs <output.sf2>
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ACOUSTIC_DIR = path.join(ROOT, 'rust', 'acoustic');
const BANK_JSON_PATH = path.join(ACOUSTIC_DIR, 'bank.json');
const VOICES_PCM_PATH = path.join(ACOUSTIC_DIR, 'voices.pcm');
const SOURCES_TXT_PATH = path.join(ACOUSTIC_DIR, 'SOURCES.txt');

const SAMPLE_RATE = 24000;
const SF2_SAMPLE_PAD_FRAMES = 46; // SF2 v2.01 §6.1 minimum trailing zero samples
const SF2_MAX_U16 = 0xffff;

// SF2 v2.01 Generator IDs
const GEN_ATTACK_VOL_ENV = 34;
const GEN_RELEASE_VOL_ENV = 38;
const GEN_INSTRUMENT = 41;
const GEN_KEY_RANGE = 43;
const GEN_VEL_RANGE = 44;
const GEN_INITIAL_ATTENUATION = 48;
const GEN_SAMPLE_ID = 53;
const GEN_SAMPLE_MODES = 54;

const SAMPLE_MODE_NO_LOOP = 0;
const SF_SAMPLE_TYPE_MONO = 1;

// Bank 0: preserve all seven CC0 instruments at GM program numbers.
const BASE_INSTRUMENTS = [
  { key: 'studio_upright',  program: 0,  name: 'Studio Upright',  prefix: 'up' },
  { key: 'silver_glock',    program: 10, name: 'Silver Glock',    prefix: 'gl' },
  { key: 'string_bass',     program: 32, name: 'String Bass',     prefix: 'sb' },
  { key: 'concert_harp',    program: 46, name: 'Concert Harp',    prefix: 'hp' },
  { key: 'chamber_strings', program: 48, name: 'Chamber Strings', prefix: 'st' },
  { key: 'forest_horn',     program: 60, name: 'Forest Horn',     prefix: 'hn' },
  { key: 'wood_flute',      program: 73, name: 'Wood Flute',      prefix: 'fl' },
];

// Bank 1: layered comparison patches referencing the same instruments (no duplicate samples).
// initialAttenuation is in SF2 centibels (10 cB = 1 dB).
// attackVolEnv / releaseVolEnv in preset zones are additive offsets in timecents (1200 tc = 2x time).
const LAYERED_PRESETS = [
  {
    bank: 1,
    program: 0,
    name: 'Piano + Glock',
    layers: [
      {
        key: 'studio_upright',
        gens: [
          genI16(GEN_INITIAL_ATTENUATION, 15), // -1.5 dB headroom
        ],
      },
      {
        key: 'silver_glock',
        gens: [
          genI16(GEN_RELEASE_VOL_ENV, 400),     // ~1.26x sparkle tail
          genI16(GEN_INITIAL_ATTENUATION, 140), // -14.0 dB quiet layer
        ],
      },
    ],
  },
  {
    bank: 1,
    program: 1,
    name: 'Warm Strings + Horn',
    layers: [
      {
        key: 'chamber_strings',
        gens: [
          genI16(GEN_ATTACK_VOL_ENV, 7800),     // ~0.09 s soft bow swell over -12000 tc base
          genI16(GEN_RELEASE_VOL_ENV, 1200),    // 2.0x warmer release tail (0.38 s -> 0.76 s)
          genI16(GEN_INITIAL_ATTENUATION, 15),  // -1.5 dB headroom
        ],
      },
      {
        key: 'forest_horn',
        gens: [
          genI16(GEN_ATTACK_VOL_ENV, 8400),     // ~0.13 s gentle brass entry
          genI16(GEN_RELEASE_VOL_ENV, 1600),    // ~2.5x smoother tail (0.24 s -> 0.60 s)
          genI16(GEN_INITIAL_ATTENUATION, 100), // -10.0 dB quiet warm cushion
        ],
      },
    ],
  },
];

function genU16(oper, value) {
  return { oper, kind: 'u16', value };
}

function genI16(oper, value) {
  return { oper, kind: 'i16', value };
}

function genRange(oper, lo, hi) {
  return { oper, kind: 'range', lo, hi };
}

function secondsToTimecents(sec) {
  if (!(sec > 0)) return -12000;
  return Math.max(-12000, Math.min(8000, Math.round(1200 * Math.log2(sec))));
}

function writeFixedAscii(buf, offset, length, text) {
  const clean = text.replace(/[^\x20-\x7e]/g, '?');
  const maxChars = Math.max(0, length - 1);
  buf.write(clean.slice(0, maxChars), offset, maxChars, 'ascii');
}

function makeChunk(id, payload) {
  const pad = payload.length & 1;
  const out = Buffer.alloc(8 + payload.length + pad);
  out.write(id, 0, 4, 'ascii');
  out.writeUInt32LE(payload.length, 4);
  payload.copy(out, 8);
  return out;
}

function makeList(type, chunks) {
  return makeChunk('LIST', Buffer.concat([Buffer.from(type, 'ascii'), ...chunks]));
}

function makeRiff(type, chunks) {
  return makeChunk('RIFF', Buffer.concat([Buffer.from(type, 'ascii'), ...chunks]));
}

function makeInfoText(id, text, maxBytes = 256) {
  const clean = text.replace(/[^\x09\x0a\x0d\x20-\x7e]/g, '?');
  const limit = maxBytes - 2; // room for 1-2 null bytes keeping chunk size even
  const raw = Buffer.from(clean, 'ascii').subarray(0, Math.max(0, limit));
  const nullBytes = raw.length % 2 === 0 ? 2 : 1;
  const payload = Buffer.alloc(raw.length + nullBytes);
  raw.copy(payload);
  return makeChunk(id, payload);
}

function makeVersionChunk() {
  const payload = Buffer.alloc(4);
  payload.writeUInt16LE(2, 0); // SF2 major version 2
  payload.writeUInt16LE(1, 2); // SF2 minor version 01
  return makeChunk('ifil', payload);
}

function writeGenerator(buf, offset, gen) {
  buf.writeUInt16LE(gen.oper, offset);
  if (gen.kind === 'u16') {
    buf.writeUInt16LE(gen.value, offset + 2);
  } else if (gen.kind === 'i16') {
    buf.writeInt16LE(gen.value, offset + 2);
  } else {
    buf.writeUInt8(gen.lo, offset + 2);
    buf.writeUInt8(gen.hi, offset + 3);
  }
}

function serializeGenerators(gens) {
  const buf = Buffer.alloc((gens.length + 1) * 4);
  gens.forEach((g, i) => writeGenerator(buf, i * 4, g));
  // Terminal record: 4 zero bytes (already zero-filled).
  return buf;
}

function serializeBags(bags, genEnd, modEnd) {
  const buf = Buffer.alloc((bags.length + 1) * 4);
  bags.forEach((b, i) => {
    buf.writeUInt16LE(b.genNdx, i * 4);
    buf.writeUInt16LE(b.modNdx, i * 4 + 2);
  });
  buf.writeUInt16LE(genEnd, bags.length * 4);
  buf.writeUInt16LE(modEnd, bags.length * 4 + 2);
  return buf;
}

function serializeEmptyMods() {
  return Buffer.alloc(10); // single terminal record of 10 zero bytes
}

function parseBankRef(ref, pcmLen, ctx) {
  if (typeof ref !== 'string' || !ref.startsWith('@bank:')) {
    throw new Error(`${ctx}: expected @bank:<offset>:<frames> reference, got ${JSON.stringify(ref)}`);
  }
  const parts = ref.slice(6).split(':');
  if (parts.length !== 2) {
    throw new Error(`${ctx}: malformed bank reference ${ref}`);
  }
  const byteOffset = Number(parts[0]);
  const frames = Number(parts[1]);
  if (!Number.isInteger(byteOffset) || byteOffset < 0 || byteOffset % 2 !== 0) {
    throw new Error(`${ctx}: invalid PCM byte offset ${parts[0]}`);
  }
  if (!Number.isInteger(frames) || frames <= 0) {
    throw new Error(`${ctx}: invalid PCM frame count ${parts[1]}`);
  }
  const byteEnd = byteOffset + frames * 2;
  if (byteEnd > pcmLen) {
    throw new Error(`${ctx}: sample range [${byteOffset}, ${byteEnd}) exceeds voices.pcm (${pcmLen} bytes)`);
  }
  return { byteOffset, byteEnd, frames };
}

function normalizeZones(rawZones, pcmLen, instKey) {
  const seenRr = new Set();
  const kept = [];

  for (let i = 0; i < rawZones.length; i++) {
    const z = rawZones[i];
    const ctx = `${instKey}.zones[${i}]`;
    const low = z.low ?? 0;
    const high = z.high ?? 127;
    const root = z.root;
    const minVel = z.minVelocity ?? 0;
    const maxVel = z.maxVelocity ?? 1;
    const rr = z.roundRobin ?? 0;

    if (!Number.isInteger(low) || !Number.isInteger(high) || low < 0 || high > 127 || low > high) {
      throw new Error(`${ctx}: invalid key range [${low}, ${high}]`);
    }
    if (!Number.isInteger(root) || root < 0 || root > 127) {
      throw new Error(`${ctx}: invalid root key ${root}`);
    }
    if (!Number.isFinite(minVel) || !Number.isFinite(maxVel) || minVel < 0 || maxVel > 1 || minVel > maxVel) {
      throw new Error(`${ctx}: invalid velocity range [${minVel}, ${maxVel}]`);
    }

    // Use only the first round-robin take per key/velocity/group slot.
    if (rr > 0) {
      const rrKey = `${low}:${high}:${minVel}:${maxVel}:${rr}`;
      if (seenRr.has(rrKey)) continue;
      seenRr.add(rrKey);
    }

    const { byteOffset, byteEnd, frames } = parseBankRef(z.file, pcmLen, ctx);
    kept.push({ low, high, root, minVel, maxVel, byteOffset, byteEnd, frames });
  }

  // Group by key range and convert contiguous float velocity layers to
  // non-overlapping MIDI 0..127 ranges.
  const byKey = new Map();
  for (const z of kept) {
    const k = `${z.low}:${z.high}`;
    let list = byKey.get(k);
    if (!list) {
      list = [];
      byKey.set(k, list);
    }
    list.push(z);
  }

  const out = [];
  for (const list of byKey.values()) {
    list.sort((a, b) => a.minVel - b.minVel || a.maxVel - b.maxVel);
    let prevHi = -1;
    for (const z of list) {
      let velLo = Math.max(0, Math.min(127, Math.round(z.minVel * 127)));
      let velHi = Math.max(0, Math.min(127, Math.round(z.maxVel * 127)));
      if (prevHi >= 0 && velLo <= prevHi && prevHi < 127) {
        velLo = Math.min(velHi, prevHi + 1);
      }
      if (velLo > velHi) {
        throw new Error(`${instKey}: collapsed MIDI velocity range [${velLo}, ${velHi}]`);
      }
      prevHi = velHi;
      out.push({ ...z, velLo, velHi });
    }
  }

  out.sort((a, b) => a.low - b.low || a.high - b.high || a.velLo - b.velLo || a.velHi - b.velHi);
  return out;
}

function assertU16Limit(label, count) {
  if (count > SF2_MAX_U16) {
    throw new Error(`SF2 ${label} count ${count} exceeds 16-bit limit (${SF2_MAX_U16})`);
  }
}

function buildSf2(bank, pcm, sourcesText) {
  const smplParts = [];
  const shdrs = [];
  const insts = [];
  const ibags = [];
  const igens = [];
  const instIndexByKey = new Map();

  let smplCursorFrames = 0;
  const zeroPad = Buffer.alloc(SF2_SAMPLE_PAD_FRAMES * 2);

  for (const spec of BASE_INSTRUMENTS) {
    const entry = bank[spec.key];
    if (!entry?.params?.sampler?.zones) {
      throw new Error(`Missing sampler entry for '${spec.key}' in bank.json`);
    }
    const sampler = entry.params.sampler;
    const zones = normalizeZones(sampler.zones, pcm.length, spec.key);
    if (zones.length === 0) {
      throw new Error(`Instrument '${spec.key}' has no usable zones`);
    }

    const instIdx = insts.length;
    instIndexByKey.set(spec.key, instIdx);
    insts.push({ name: spec.name, bagNdx: ibags.length });

    // Global instrument zone: shared musical volume envelope + one-shot mode.
    const attackTc = secondsToTimecents(sampler.attack ?? 0.0008);
    const releaseTc = secondsToTimecents(sampler.release ?? 0.3);
    ibags.push({ genNdx: igens.length, modNdx: 0 });
    igens.push(
      genI16(GEN_ATTACK_VOL_ENV, attackTc),
      genI16(GEN_RELEASE_VOL_ENV, releaseTc),
      genU16(GEN_SAMPLE_MODES, SAMPLE_MODE_NO_LOOP),
    );

    // One sample + one instrument zone per kept key/velocity split.
    zones.forEach((z, zi) => {
      const sampleIdx = shdrs.length;
      const start = smplCursorFrames;
      const end = start + z.frames;
      smplParts.push(pcm.subarray(z.byteOffset, z.byteEnd), zeroPad);
      smplCursorFrames = end + SF2_SAMPLE_PAD_FRAMES;

      const sampleName = `${spec.prefix}_${String(z.root).padStart(3, '0')}_${String(zi).padStart(2, '0')}`;
      shdrs.push({
        name: sampleName,
        start,
        end,
        startLoop: start, // unlooped sample: start <= startLoop <= endLoop <= end
        endLoop: start,
        sampleRate: SAMPLE_RATE,
        originalPitch: z.root,
        pitchCorrection: 0,
        sampleLink: 0,
        sampleType: SF_SAMPLE_TYPE_MONO,
      });

      ibags.push({ genNdx: igens.length, modNdx: 0 });
      // SF2 v2.01 §7.9: keyRange first, velRange second, sampleID last.
      igens.push(genRange(GEN_KEY_RANGE, z.low, z.high));
      if (z.velLo > 0 || z.velHi < 127) {
        igens.push(genRange(GEN_VEL_RANGE, z.velLo, z.velHi));
      }
      igens.push(genU16(GEN_SAMPLE_ID, sampleIdx));
    });
  }

  // Build presets: bank 0 individual instruments + bank 1 layered patches, sorted by (bank, program).
  const presetSpecs = [
    ...BASE_INSTRUMENTS.map((spec) => ({
      bank: 0,
      program: spec.program,
      name: spec.name,
      layers: [{ key: spec.key, gens: [] }],
    })),
    ...LAYERED_PRESETS,
  ].sort((a, b) => a.bank - b.bank || a.program - b.program);

  const phdrs = [];
  const pbags = [];
  const pgens = [];

  for (const preset of presetSpecs) {
    phdrs.push({
      name: preset.name,
      program: preset.program,
      bank: preset.bank,
      bagNdx: pbags.length,
    });
    for (const layer of preset.layers) {
      const instIdx = instIndexByKey.get(layer.key);
      if (instIdx === undefined) {
        throw new Error(`Layered preset '${preset.name}' references unknown instrument '${layer.key}'`);
      }
      pbags.push({ genNdx: pgens.length, modNdx: 0 });
      // SF2 v2.01 §7.5: instrument MUST be the last generator in a preset zone.
      for (const g of layer.gens) pgens.push(g);
      pgens.push(genU16(GEN_INSTRUMENT, instIdx));
    }
  }

  assertU16Limit('phdr', phdrs.length + 1);
  assertU16Limit('pbag', pbags.length + 1);
  assertU16Limit('pgen', pgens.length + 1);
  assertU16Limit('inst', insts.length + 1);
  assertU16Limit('ibag', ibags.length + 1);
  assertU16Limit('igen', igens.length + 1);
  assertU16Limit('shdr', shdrs.length + 1);

  // Serialize phdr (38 bytes/record + EOP terminal record)
  const phdrBuf = Buffer.alloc((phdrs.length + 1) * 38);
  phdrs.forEach((p, i) => {
    const o = i * 38;
    writeFixedAscii(phdrBuf, o, 20, p.name);
    phdrBuf.writeUInt16LE(p.program, o + 20);
    phdrBuf.writeUInt16LE(p.bank, o + 22);
    phdrBuf.writeUInt16LE(p.bagNdx, o + 24);
  });
  const eopOff = phdrs.length * 38;
  writeFixedAscii(phdrBuf, eopOff, 20, 'EOP');
  phdrBuf.writeUInt16LE(pbags.length, eopOff + 24);

  // Serialize inst (22 bytes/record + EOI terminal record)
  const instBuf = Buffer.alloc((insts.length + 1) * 22);
  insts.forEach((inst, i) => {
    const o = i * 22;
    writeFixedAscii(instBuf, o, 20, inst.name);
    instBuf.writeUInt16LE(inst.bagNdx, o + 20);
  });
  const eoiOff = insts.length * 22;
  writeFixedAscii(instBuf, eoiOff, 20, 'EOI');
  instBuf.writeUInt16LE(ibags.length, eoiOff + 20);

  // Serialize shdr (46 bytes/record + EOS terminal record)
  const shdrBuf = Buffer.alloc((shdrs.length + 1) * 46);
  shdrs.forEach((s, i) => {
    const o = i * 46;
    writeFixedAscii(shdrBuf, o, 20, s.name);
    shdrBuf.writeUInt32LE(s.start, o + 20);
    shdrBuf.writeUInt32LE(s.end, o + 24);
    shdrBuf.writeUInt32LE(s.startLoop, o + 28);
    shdrBuf.writeUInt32LE(s.endLoop, o + 32);
    shdrBuf.writeUInt32LE(s.sampleRate, o + 36);
    shdrBuf.writeUInt8(s.originalPitch, o + 40);
    shdrBuf.writeInt8(s.pitchCorrection, o + 41);
    shdrBuf.writeUInt16LE(s.sampleLink, o + 42);
    shdrBuf.writeUInt16LE(s.sampleType, o + 44);
  });
  writeFixedAscii(shdrBuf, shdrs.length * 46, 20, 'EOS');

  // INFO metadata list
  const infoList = makeList('INFO', [
    makeVersionChunk(),
    makeInfoText('isng', 'EMU8000'),
    makeInfoText('INAM', 'Hemiola Acoustic CC0'),
    makeInfoText('IPRD', 'Hemiola'),
    makeInfoText('IENG', 'Hemiola'),
    makeInfoText('ICRD', new Date().toISOString().slice(0, 10)),
    makeInfoText('ICOP', 'CC0 1.0 Universal - VSCO 2 Community Edition'),
    makeInfoText('ISFT', 'hemiola scripts/export-sf2.mjs'),
    makeInfoText(
      'ICMT',
      `First round-robin takes exported as SF2 v2.01 (bank 0 GM + bank 1 layered patches).\n${sourcesText.trim()}`,
      65536,
    ),
  ]);

  // Sample data list
  const sdtaList = makeList('sdta', [
    makeChunk('smpl', Buffer.concat(smplParts)),
  ]);

  // Preset data list (exact SF2 v2.01 subchunk order)
  const pdtaList = makeList('pdta', [
    makeChunk('phdr', phdrBuf),
    makeChunk('pbag', serializeBags(pbags, pgens.length, 0)),
    makeChunk('pmod', serializeEmptyMods()),
    makeChunk('pgen', serializeGenerators(pgens)),
    makeChunk('inst', instBuf),
    makeChunk('ibag', serializeBags(ibags, igens.length, 0)),
    makeChunk('imod', serializeEmptyMods()),
    makeChunk('igen', serializeGenerators(igens)),
    makeChunk('shdr', shdrBuf),
  ]);

  return {
    sf2: makeRiff('sfbk', [infoList, sdtaList, pdtaList]),
    presetCount: phdrs.length,
    instrumentCount: insts.length,
    sampleCount: shdrs.length,
  };
}

function main() {
  const args = process.argv.slice(2);
  if (args.length !== 1 || args[0] === '-h' || args[0] === '--help') {
    console.error('Usage: node scripts/export-sf2.mjs <output.sf2>');
    process.exit(args.length === 1 ? 0 : 1);
  }

  const outPath = path.resolve(args[0]);
  if (fs.existsSync(outPath)) {
    console.error(`Refusing to overwrite existing file: ${outPath}`);
    process.exit(1);
  }

  const bank = JSON.parse(fs.readFileSync(BANK_JSON_PATH, 'utf8'));
  const pcm = fs.readFileSync(VOICES_PCM_PATH);
  const sourcesText = fs.readFileSync(SOURCES_TXT_PATH, 'utf8');

  const { sf2, presetCount, instrumentCount, sampleCount } = buildSf2(bank, pcm, sourcesText);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, sf2, { flag: 'wx' });

  console.log(
    `Wrote ${outPath} (${sf2.length} bytes): ${presetCount} presets, ${instrumentCount} instruments, ${sampleCount} samples`,
  );
}

main();

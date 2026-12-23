import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const shared = readFileSync(resolve(root, 'shared/converter.js'), 'utf8');

const expectedRuntime =
  `// generated from shared/converter.js — run node scripts/build-converter.mjs\n` +
  `export const CONVERTER = ${JSON.stringify(shared)};\n`;

const runtimeSrc = readFileSync(resolve(root, 'runtime/src/converter-source.js'), 'utf8');
const rustSrc = readFileSync(resolve(root, 'rust/src/converter.js'), 'utf8');

let failed = false;
if (runtimeSrc !== expectedRuntime) {
  console.error('STALE: runtime/src/converter-source.js is out of sync with shared/converter.js');
  failed = true;
}
if (rustSrc !== shared) {
  console.error('STALE: rust/src/converter.js is out of sync with shared/converter.js');
  failed = true;
}
if (failed) {
  console.error('Run: node scripts/build-converter.mjs');
  process.exit(1);
}
console.log('ok: converter sources are in sync with shared/converter.js');

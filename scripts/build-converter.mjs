import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const text = readFileSync(resolve(root, 'shared/converter.js'), 'utf8');

const runtimeOut =
  `// generated from shared/converter.js — run node scripts/build-converter.mjs\n` +
  `export const CONVERTER = ${JSON.stringify(text)};\n`;

writeFileSync(resolve(root, 'runtime/src/converter-source.js'), runtimeOut);
writeFileSync(resolve(root, 'rust/src/converter.js'), text);
console.log('generated runtime/src/converter-source.js and rust/src/converter.js from shared/converter.js');

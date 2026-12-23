import * as pattern from '../vendor/pattern/index.mjs';
import * as mini from '../vendor/mini/index.mjs';
import * as controls from '../vendor/controls.mjs';
mini.miniAllStrings();
const lib = { ...pattern, ...mini, ...controls };
globalThis.Strudel = lib;
for (const k of Object.keys(lib)) { if (!(k in globalThis)) globalThis[k] = lib[k]; }

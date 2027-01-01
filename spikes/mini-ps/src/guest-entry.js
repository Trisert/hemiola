import * as pattern from '../../../runtime/vendor/strudel/pattern/index.mjs';
import * as mini from '../../../runtime/vendor/strudel/mini/index.mjs';
import * as controls from '../../../runtime/vendor/strudel/controls.mjs';
mini.miniAllStrings();
const lib = { ...pattern, ...mini, ...controls };
globalThis.Strudel = lib;
for (const k of Object.keys(lib)) { if (!(k in globalThis)) globalThis[k] = lib[k]; }

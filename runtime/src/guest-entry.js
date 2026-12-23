import * as pattern from '../vendor/strudel/pattern/index.mjs';
import * as mini from '../vendor/strudel/mini/index.mjs';
import * as controls from '../vendor/strudel/controls.mjs';

// Make bare strings use Strudel mini-notation ("bd [sd sd]", "c3 [e3 g3]", ...).
mini.miniAllStrings();

const lib = { ...pattern, ...mini, ...controls };
globalThis.Strudel = lib;
// Put every Strudel export on the PS global object so user scripts can call
// s(..), note(..), sequence(..), stack(..) as bare names.
for (const k of Object.keys(lib)) {
  if (!(k in globalThis)) {
    globalThis[k] = lib[k];
  }
}

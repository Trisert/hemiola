# Mini-notation under PsychoScript — spike report

**Status: works.** `@strudel/mini` now parses mini-notation inside PsychoScript 0.21 and is integrated in `runtime/`.

## Problem

The generated Peggy parser (`runtime/vendor/strudel/mini/krill-parser.js`) used two patterns that PsychoScript refuses:

1. `peg$subclass()` did `child.prototype = new C()` where `C` is a plain function. PsychoScript only allows `new` on classes.
2. Parser AST stubs (`AtomStub`, `PatternStub`, `OperatorStub`, `ElementStub`, `CommandStub`) were plain constructor functions invoked with `new`, and `peg$SyntaxError` was a plain function invoked with `new`.

## Patch

- `peg$subclass` now uses `Object.create(parent.prototype)` instead of `new C()`.
- `peg$SyntaxError` became `class peg$SyntaxError extends Error { ... }` (no `Object.setPrototypeOf`).
- The five AST stub constructors became ES `class` declarations inside `peg$parse`.
- Runtime entry calls `mini.miniAllStrings()` so bare strings are parsed as mini-notation (as in normal Strudel).

Source of truth for the patched copy now used by the app: `runtime/vendor/strudel/mini/`.
The spike imports the shared sources directly from `src/guest-entry.js`.

## Verification (`bun run.mjs`)

- `s("bd [sd sd]")` → `["bd","sd","sd"]`
- `note("c3 [e3 g3]")` → `["c3","e3","g3"]`
- `note("c3 e3 g3").fast(2)` → `["c3","c3","e3","e3","g3","g3"]`
- `s("bd(3,8)")` → `["bd","bd","bd"]`
- `stack(s("bd*4"), note("c3 e3"))` → 4× `bd`, then `c3`,`e3`
- malformed `s("bd [sd")` → catchable `[mini] parse error ...` instead of crashing the interpreter.

Reproduce:

```sh
(cd runtime && bun install --frozen-lockfile)
cd spikes/mini-ps
bun install --frozen-lockfile
bun run bundle   # rebuilds mini-ps.bundle.js from runtime/vendor/strudel
bun run.mjs
```

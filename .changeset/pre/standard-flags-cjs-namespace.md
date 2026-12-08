---
'flags': patch
---

`flags/register` gives the same module namespace as a bundler. `import` of a flags file now always gets an ES module, also in a CommonJS package, so the namespace has no `default`. The CommonJS output of `compileFlagsFile` (for `require()`) sets `__esModule` and assigns the exports in the order of their names, as in the namespace of an ES module. Before, `import * as flags` of a flags file under `tsx` in a CommonJS package had an extra `default` and the flags in the order of the file, so `Object.values(flags)` gave other precompute codes than the bundled application.

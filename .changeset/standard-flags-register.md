---
'flags': minor
---

Add `flags/register`, which lets Node.js load flags files without a bundler, e.g. `tsx --import flags/register scripts/generate.ts` or `node --import flags/register …` (Node.js 20.6 or newer). It works for `import` and for `require()`, in ES module and in CommonJS packages. A source module which an ES module imports as CommonJS (`{ default, 'module.exports' }`, e.g. compiled by `tsx` in a CommonJS package) is now a valid source, in `flag()` and in the manifest. `compileFlagsFile` takes `format: 'commonjs'`.

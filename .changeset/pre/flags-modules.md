---
'flags': minor
---

Add flags modules: each export of a module whose name ends in `.flags.ts` (or `.flags.js`, `.flags.tsx`, …) is a flag. The new `flags/manifest` creates the manifest of the flags from these modules (`createManifest`, `validateFlagsManifest`), and `flags/tooling` has the functions for build plugins (`isFlagsModuleName`, `findFlagsModules`, `createFlagsModulesIndex`, `watchFlagsModules`, `writeManifestFromBuild`). The plugins find the flags modules by their name, and skip `node_modules`, the output of builds, hidden directories and symbolic links. Two files of one flags module in one directory, e.g. `shop.flags.ts` and `shop.flags`, fail the build.

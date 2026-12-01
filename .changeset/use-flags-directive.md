---
'flags': minor
---

Add the `'use flags'` directive: each export of a module which starts with `'use flags'` is a flag. The new `flags/manifest` creates the manifest of the flags from these modules (`createManifest`, `validateFlagsManifest`), and `flags/tooling` has the functions for build plugins (`hasUseFlagsDirective`, `findFlagsModules`, `createFlagsModulesIndex`, `watchFlagsModules`, `writeManifestFromBuild`). The scan and the watch skip `node_modules`, the output of builds and hidden directories, and do not follow symbolic links.

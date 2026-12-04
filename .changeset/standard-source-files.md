---
'flags': minor
'@flags-sdk/next': minor
'@flags-sdk/sveltekit': minor
---

Add source modules. A file `flags/sources/<name>.ts`, in the directory of the application or in `src`, is a source: it exports `adapter` and, if necessary, `getEvaluationContext`. A flag imports the module and gets it as its source: `import * as shop from './flags/sources/shop'` and `flag({ key, source: shop })`. The types of the evaluation context and of the input come from the module. The plugins of Next.js and SvelteKit find the source modules with the flags modules, and the manifest lists the sources by the names of their files, e.g. `"sources": { "shop": { "module": "flags/sources/shop.ts" } }`, and gives each flag the name of its source. Two source modules with the same name fail the build, and a source module with other exports fails the manifest. `defineSource()` still creates a source in code, without a name in the manifest.

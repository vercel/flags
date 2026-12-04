---
'@flags-sdk/next': minor
'@flags-sdk/sveltekit': minor
---

Add `getManifest()`, which gives the manifest of the flags to server code, e.g. to a page which shows the flags for debugging: `@flags-sdk/next/manifest` and the new `@flags-sdk/sveltekit/manifest`. It imports the flags modules, the flags files and the source modules which the plugin found, and evaluates no flag. It works in development and in a build. In SvelteKit, the plugin `flags()` gives the list of the modules as the virtual module `virtual:flags-sdk/modules`, which follows the files in `vite dev`. `loadManifest` of `@flags-sdk/next/manifest` is deprecated: use `getManifest`.

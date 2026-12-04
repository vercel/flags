---
'flags': minor
'@flags-sdk/next': minor
'@flags-sdk/sveltekit': minor
---

Add `getManifest()` to `flags/manifest`. It gives the manifest of the flags to server code, e.g. to a page which shows the flags for debugging, in each framework. It imports the flags modules, the flags files and the source modules, and evaluates no flag. The build plugin of the framework gives the list of the modules through the new replaceable module `flags/modules`, as it does for `flags/framework`: `withFlags` points it to `@flags-sdk/next/modules`, which its loader fills, and `flags()` of SvelteKit to its virtual module `virtual:flags-sdk/modules`, which follows the files in `vite dev`. Without a plugin, `getManifest()` throws. `getManifest` and `loadManifest` of `@flags-sdk/next/manifest` are deprecated names of it.

---
'flags': minor
'@flags-sdk/next': minor
'@flags-sdk/sveltekit': minor
---

Add flags files. A file `*.flags` declares flags as data: `source <name>` names the source module `flags/sources/<name>.ts`, and `flag <name> { … }` declares a flag with a JSON5 body (`key`, `source`, `description`, `type`, `defaultValue`, `options`). A flag without `type` is a boolean flag: the type is never inferred from `defaultValue` or `options`. `withFlags` compiles flags files with a Turbopack loader, and the Vite plugin of SvelteKit with a transform, into modules with `flag()`. The plugins write a declaration file next to each flags file (`shop.flags.d.ts`), with the value type and the input of the source of each flag (`FlagOfSource`). An error in a flags file fails the build with its line and column. The manifest has the flags of the flags files. `flags/tooling` exports `compileFlagsFile`, `parseFlagsFile` and the functions for the declaration files. `flag()` takes an optional `type`, which the manifest uses before it infers the type.

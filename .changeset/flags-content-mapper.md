---
"flags": minor
"@flags-sdk/next": minor
"@flags-sdk/sveltekit": minor
---

TypeScript 7.1 can now check imports from `.flags` files without generated `.flags.d.ts` files.

To enable the mapper, add `contentMappers` at the top level of `tsconfig.json`, outside `compilerOptions`:

```json
{
  "contentMappers": [{ "package": "flags", "extensions": [".flags"] }]
}
```

Run `tsc --noEmit --runExternalCode`. Add `--runExternalCode` to the `tsc` commands you use locally and in CI. This option lets TypeScript run the mapper.

The framework plugins still generate declarations by default. If your editor and all build checks support the mapper, keep the runtime plugin and disable declaration generation:

- Next.js: `withFlags(config, { declarations: false })`
- SvelteKit: `flags({ declarations: false })`

Then delete the generated `.flags.d.ts` files and remove any separate `flags typegen` step.

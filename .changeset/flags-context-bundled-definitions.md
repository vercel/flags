---
'@vercel/flags-core': minor
---

Read bundled definitions from the datafiles the Vercel runtime embeds in the function, through `getBundledDefinitions` on the flags context, and during a build from the datafile snapshots Vercel CLI provides in `VERCEL_SNAPSHOTS_DIR`, before falling back to the generated `@vercel/flags-definitions` module.

---
'@vercel/prepare-flags-definitions': minor
---

Stop embedding `fetchedAt` in the generated `@vercel/flags-definitions` module and the datafile snapshots, so the output only changes when a datafile does and builds stay deterministic. Bundled definitions now have an unknown age in `@vercel/flags-core`.

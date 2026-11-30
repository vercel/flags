---
'@vercel/prepare-flags-definitions': patch
---

Leave `fetchedAt` out of the datafile snapshots written to `snapshotsDir`, so a snapshot only changes when its datafile does. The generated `@vercel/flags-definitions` module still includes it.

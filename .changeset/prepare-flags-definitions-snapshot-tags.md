---
'@vercel/prepare-flags-definitions': minor
---

Copy the `x-vercel-flags-snapshot-tag` header of datafile responses into the bundled definitions and snapshots as `snapshotTag`, after verifying a v2 tag against the response content. Corrupt tagged responses are never bundled; absent or older-version headers leave the tag out.

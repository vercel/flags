---
'@vercel/flags-core': minor
---

The stream client now requests stream patches with `x-vercel-flags-accept-patch` and applies them to the held datafile, reconnecting without `X-Revision` for a full datafile when a patch does not fit.

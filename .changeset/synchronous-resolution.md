---
"flags": minor
"@vercel/flags-core": minor
---

Use the synchronous `postProcess` option on a TypeScript flag to select its final value from OpenFeature resolution details. For these flags, the Vercel provider includes the experiment assignment reason in `flagMetadata['vercel.assignmentReason']` when available.

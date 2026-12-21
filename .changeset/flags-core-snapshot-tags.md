---
'@vercel/flags-core': minor
---

Support snapshot tags (v2). The client announces the `snapshot-tag-v2` stream capability and keeps the `x-vercel-flags-snapshot-tag` of datafile responses and stream messages as `snapshotTag`: `v2:` plus the first 16 bytes of the SHA-256 of the RFC 8785 canonical JSON of the response object (without the root properties `snapshotTag`, `fetchedAt`, `_origin` and `metrics`). Tagged snapshots are verified against their content before they are stored, and a granted `primed` only confirms held data whose contents still hash to the tag; otherwise the client reconnects once for a full snapshot. A verified same-revision snapshot heals locally mutated data. Servers without the capability, and older tags, keep the previous behavior without hashing. Adds `canonicalize` as a bundled dependency.

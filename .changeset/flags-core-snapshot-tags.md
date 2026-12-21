---
'@vercel/flags-core': minor
---

Support snapshot tags. The client keeps the `x-vercel-flags-snapshot-tag` of datafile responses and stream messages as `snapshotTag`, announces the `snapshot-tag` stream capability and sends the held tag next to `X-Revision`, so a server that grants it can confirm the held data exactly or send a full snapshot. A same-revision snapshot with a new tag replaces the held data. Servers without the capability keep the previous behavior.

---
'@vercel/flags-core': patch
---

Explicitly send `Accept-Encoding: gzip` on the stream connection (except on Bun, which keeps `identity` because of oven-sh/bun#41439) so gzip-compressed streams are decoded incrementally, message by message. Plain NDJSON responses keep working.

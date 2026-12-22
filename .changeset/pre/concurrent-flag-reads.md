---
'flags': patch
---

Combine concurrent flag calls that share a request, context and bulk provider. A single call uses the individual provider method without waiting for a batching timer.

---
'flags': patch
---

Reduce promise allocations in `evaluate()` when several flags share a bulk provider. Also avoid extra promises when reading the request scope in CommonJS builds.

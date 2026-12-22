---
'flags': patch
---

Share provider calls between concurrent flags and resolvers that call `evaluateProvider()`. Resolvers can still skip the provider or transform its result.

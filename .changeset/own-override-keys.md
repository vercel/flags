---
'flags': patch
---

An override applies only for a key which the override token has. Before, a valid token for one flag also overrode a flag whose key is a property of `Object.prototype`, e.g. `constructor` or `toString`, with the inherited value.

---
'@vercel/flags-core': patch
---

Evaluate `containsAllOf`, `containsAnyOf`, and `containsNoneOf` directly with `Set<unknown>` instead of branching on string-filtered sets, fixing `containsAllOf` dropping non-string right-hand elements when the left-hand array contains unique strings (and avoiding the quadratic fallback for duplicates or non-strings). Restrict `getProperty` entity lookups to own properties of non-null objects using `Object.hasOwn` (matching `ownsLayerSlot`), so inherited prototype properties are ignored and traversing through primitive values returns `undefined` instead of throwing.

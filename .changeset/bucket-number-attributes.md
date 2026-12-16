---
'@vercel/flags-core': patch
---

Splits, rollouts, and segment splits now bucket on number attributes. Before, a number as the base value always got the default variant, or was left out of the segment. A finite number now hashes as its string form, so `42` and `'42'` get the same variant. String values keep their assignments.

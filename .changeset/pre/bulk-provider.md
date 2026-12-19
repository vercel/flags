---
"flags": patch
"@vercel/flags-core": patch
---

Use the optional experimental_resolveBulkEvaluation method in evaluate() to share a Vercel provider read across flags with the same context. Each flag keeps its default value and exposure settings.

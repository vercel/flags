---
'@vercel/flags-core': patch
---

If a flag throws during bulk evaluation, return its default value and an error for that flag. Keep the results of the other flags in the batch.

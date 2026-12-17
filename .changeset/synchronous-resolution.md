---
"flags": minor
"@vercel/flags-core": minor
---

Call `flag.details()` to read the value and OpenFeature resolution details on the server. Use `ignoreOverrides: true` on regular calls, detailed reads or batch evaluations to skip SDK overrides. The Vercel provider includes the experiment assignment reason in OpenFeature flag metadata when available.

---
'flags': minor
---

The Flags SDK has no adapters: each flag has a source, whose OpenFeature provider evaluates it. `flag()` throws for a flag without a source, and for a flag with `adapter` or `identify`. `getEvaluationContext` of the source replaces `identify`, and a source module which exports `provider = new VercelProvider()` of `@vercel/flags-core/openfeature` replaces `adapter: vercelAdapter()`. A `decide` function stays for a flag with a source: it replaces the provider, and gets the evaluation context as `entities`, and the headers and the cookies of the request. `flag.run()`, `flag.identify`, `flag.decide`, `flag.adapter`, the `bulkDecide` of `evaluate()`, and the types `Adapter` and `Identify` are removed. The adapter packages (`@flags-sdk/vercel` and the others) are for flags v4.

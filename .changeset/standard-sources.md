---
'flags': minor
---

Add sources. `defineSource({ adapter, getEvaluationContext? })` combines an adapter with the function which creates its evaluation context, and `flag({ key, source })` evaluates a flag with them. The SDK calls `getEvaluationContext({ request })` one time for each request and source, and the adapter receives the evaluation context as `entities`. `evaluate()` batches the flags of a source through `bulkDecide`, also without an `adapterId`. When `getEvaluationContext` throws, the flags of the source return their `defaultValue`, and overrides still apply. A flag with a source has no `adapter` and no `identify`. Flags with `adapter` and `identify` work as before.

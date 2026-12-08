---
'flags': minor
---

Add the input of a call. `flag({ input })` and `evaluate(flags, { input })` give an input to the source of the flag, and `getEvaluationContext({ request, input })` receives it. The type of `input` in `getEvaluationContext` sets the input of the flags of the source: if it can not be `undefined`, each call must give it, and the flag can not be precomputed. `evaluate()` takes one input, which must fit the input of each flag. The SDK calls `getEvaluationContext` one time for each request, source and input: plain data is compared by its content, other inputs by identity. The options can also contain the `request`, e.g. `flag({ input, request })` in the Pages Router.

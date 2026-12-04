---
'flags': minor
---

Add sources and OpenFeature providers. `defineSource({ provider, project?, getEvaluationContext? })` connects an OpenFeature provider to a flag project, and `source.bindFlag(key, options)` declares a flag which the provider evaluates. `defineFlag({ key, decide })` declares an inline flag. The evaluation context comes from a chain: the call side, then the flag, then the source. Each step and each flag runs one time per request and input. A flag which fails returns its `defaultValue`, or else throws a `FlagEvaluationError`. The `flag` function of v4 does not change.

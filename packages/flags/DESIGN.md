# Flag declarations on standard

This is the target design. Keep existing TypeScript declarations available until the application migration is complete.

## Files

Only .flags files declare flags. Generate imports and types from local files without credentials or network access. Discovery reads the declarations without executing application code. Browser stubs expose keys only.

- `flags/sources/<name>.ts` exports a provider, optional origin and optional getEvaluationContext. Construct the provider inline or import it from `flags/providers/`. The providers directory needs no special loader.
- `flags/contexts/<name>.ts` exports getEvaluationContext. Several sources can share the same function.
- `flags/resolvers/<name>.ts` exports resolve. An explicit resolver reference lets multiple flags share code.

```text
source vercel-site
context reliable-team

flag projectInsights {
  context: "project"
  defaultValue: false
}

flag publicBanner {
  context: null
  defaultValue: false
}
```

## Evaluation

Select one context function. A flag setting takes precedence over the file setting, which takes precedence over the source. A null setting disables inheritance. Pass request and input to the selected function. Cache its promise per request, function and input, including failures.

A caller can supply evaluationContext to skip that function. Its type comes from the awaited function result. A call accepts either input or evaluationContext. If input is required, one of the two must be present. Apply the same rules to details and evaluate. A batch must satisfy every flag. Include the resolved entities in the decision cache key. Keep reads that ignore overrides separate.

## Resolution

A source alone uses the provider. A resolver alone implements a local decision. With both, the resolver can call evaluateProvider to obtain resolution details. Reject declarations that specify neither. Preserve origin metadata and pass providerOptions through to the provider.

The declaration describes the public result. Validate, report and precompute that result. Toolbar overrides supply public values. A provider read inside a resolver must not report a second exposure. Callers that need the actual assignment use ignoreOverrides on the outer evaluation. Define a separate raw provider type and fallback before supporting transformations that change value types.

## Rollout

1. Add named contexts and typed call overrides.
2. Support providerOptions and origin in .flags files.
3. Add local resolvers.
4. Add provider-backed resolvers and test deferred exposure.
5. Convert vercel-site and verify discovery, targeting, overrides and exposure.
6. Remove the public TypeScript declaration APIs. Keep compiler helpers internal.

Resolvers receive the effective flag key in `params.key`. If the declaration omits `key`, the SDK uses the flag name.

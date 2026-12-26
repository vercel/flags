---
'@flags-sdk/precompute': minor
---

Add precomputed item groups for static App Router variants. Use `withPrecomputedRoutes` from `@flags-sdk/precompute/next/plugin` and `withPrecomputed` from `@flags-sdk/precompute/next` with `[=group]` segments. Neither requires the Flags SDK. The build checks item keys along each route and requires explicit Proxy matchers. The new codes need no signing key. Existing signed precompute calls in `flags` keep their current behavior.

Use typed `when`/`requires`, `forbid` and `allowed` constraints to generate compatible variants and validate request values. Child generators preserve the parent's choices.

---
'@flags-sdk/precompute': minor
'@flags-sdk/next': minor
---

Add precomputed item groups for static App Router variants. Use `definePrecomputed` and `withPrecomputed` with `[=group]` segments. The build checks item keys along each route and requires explicit Proxy matchers. The new codes need no signing key. Existing signed precompute calls in `flags` keep their current behavior.

Use typed `when`/`requires`, `forbid` and `allowed` constraints to generate compatible variants and validate request values. Child generators preserve the parent's choices.

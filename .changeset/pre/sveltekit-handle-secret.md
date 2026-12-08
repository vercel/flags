---
'flags': patch
'@flags-sdk/sveltekit': patch
---

`createHandle({ secret })` of SvelteKit checks the override cookies of a request with its `secret` again, before `FLAGS_SECRET`. Since the one runtime of v5, the overrides were read with `FLAGS_SECRET` only, so a cookie for that key was accepted although the hook has another secret. `runtime.onInvoke(request, next, { secret })` gives a request its secret for the overrides, in its own state of the request: no value, evaluation context or override which the request accepted with another key is used. `getOverrides(cookie, secret)` takes the secret before `FLAGS_SECRET`, and `getEvaluatedFlagValues(request, { secret })` reads the values of that state.

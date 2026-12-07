---
'flags': patch
'@flags-sdk/sveltekit': patch
---

`createHandle({ secret })` of SvelteKit checks the override cookies of a request with its `secret` again, before `FLAGS_SECRET`. Since the one runtime of v5, the overrides were read with `FLAGS_SECRET` only, so a cookie for that key was accepted although the hook has another secret. `runtime.onInvoke(request, next, { secret })` gives a request its secret for the overrides, and `getOverrides(cookie, secret)` takes it before `FLAGS_SECRET`.

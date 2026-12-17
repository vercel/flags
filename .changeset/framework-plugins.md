---
"flags": major
"@flags-sdk/next": minor
"@flags-sdk/sveltekit": minor
"@flags-sdk/vercel": patch
---

Import framework functions from `flags`. The SDK no longer exports `flags/next` or `flags/sveltekit`.

- For Next.js, wrap the configuration with `withFlags` from `@flags-sdk/next/plugin`.
- For SvelteKit, add `flags()` from `@flags-sdk/sveltekit/vite` to the Vite plugins.

Keep existing flag declarations, adapters, and precompute calls. In scripts and middleware, pass a request to a flag, `evaluate`, or `precompute`. No registration or TypeScript configuration is necessary.

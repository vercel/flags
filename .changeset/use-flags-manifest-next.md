---
'@flags-sdk/next': minor
---

Add the manifest of the flags. With the route `export { GET } from '@flags-sdk/next/manifest'` in `app/.well-known/flags/manifest.json/route.ts`, `next dev` serves the manifest of all flags modules (`*.flags.ts`), and `next build` writes it into `.next/flags-manifest.json`. `next dev` and `next build` find the flags modules one time; in `next dev`, a watch without `node_modules` keeps their list up to date. `withFlags` returns a function of the phase. `withFlags` also accepts a `next` version other than the one of this package in its types.

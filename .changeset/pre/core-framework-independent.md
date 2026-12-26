---
"@vercel/flags-core": major
---

Remove the Next.js entry points from the client and OpenFeature provider. In Next.js, use the Flags SDK with `@flags-sdk/next`. If you call core or OpenFeature directly in a Server Component, await `connection()` before evaluation. Background work now uses `@vercel/functions` by default. Set `waitUntil: after` to keep the previous Next.js behavior.

---
"@vercel/flags-core": patch
"@flags-sdk/next": patch
---

Replace `"use cache"` (`expire: 0`) wrappers in `@vercel/flags-core`'s Next.js entry point with `next/cache` `io()` on Next.js 16.3+ (keeping `"use cache"` fallback for older Next.js versions) and coalesce per-render `headers()`/`cookies()` reads in `@flags-sdk/next` with `React.cache`.

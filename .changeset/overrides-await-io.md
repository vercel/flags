---
'flags': patch
---

Stop a flag with an override cookie from aborting runtime prefetches in Next.js. With Cache Components and Partial Prefetching, the `vercel-flag-overrides` cookie is readable during the runtime prerender of a prefetch, and the check of the token against the clock aborted that prerender. `flags/next` now awaits `io()` of `next/cache` (Next.js 16.3.0 and later) before the check, so only the content which depends on the flag is left out of the prefetch.

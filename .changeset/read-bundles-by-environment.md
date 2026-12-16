---
'@vercel/flags-core': patch
---

Read OIDC bundled definitions by project id and environment, and replace cached data when the stream names another project or environment.

The environment comes from the `environment` claim of the OIDC token (custom environments count as `preview`), or from `VERCEL_ENV` when no token is needed. Bundles from older CLI versions are still used when they belong to the same project and environment. When the stream answers `primed` for another project or environment than the cached datafile, the SDK reconnects once without `X-Revision` and the full datafile replaces the cache, even if it is not newer.

---
'flags': minor
---

Experimental: precompute can sign with a key derived from `VERCEL_PROJECT_KEY`.

This only takes effect when Vercel provides `VERCEL_PROJECT_KEY` to a deployment, which currently requires an internal Vercel flag to be enabled for the team. Without it, nothing changes: precompute falls back to `VERCEL_DEPLOYMENT_KEY` as before, and a `secret`, `FLAGS_SECRET` or `FLAGS_PRECOMPUTE_SECRET` still wins over both. The behavior may change and is not documented yet.

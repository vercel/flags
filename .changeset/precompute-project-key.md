---
'flags': minor
---

Precompute signs with a key derived from `VERCEL_PROJECT_KEY` when Vercel provides it for the project. The key is the same in every deployment of a project, so a code is valid in every deployment, build output which embeds codes is the same across deployments, and a restored build cache stays valid.

Without `VERCEL_PROJECT_KEY`, precompute falls back to `VERCEL_DEPLOYMENT_KEY` as before: a code is only valid in the deployment which created it. A `secret`, `FLAGS_SECRET` or `FLAGS_PRECOMPUTE_SECRET` still wins over both.

A deployment which gains `VERCEL_PROJECT_KEY` signs with a new key. This is fine, because the build and the runtime of one deployment always see the same variables.

In a Turborepo task, add `VERCEL_PROJECT_KEY` and `VERCEL_DEPLOYMENT_KEY` to the `env` of the task in `turbo.json`. Listing both is always correct. When every build of the task has `VERCEL_PROJECT_KEY`, list only that one, so that the hash of the task is the same across deployments and the cached output is reused.

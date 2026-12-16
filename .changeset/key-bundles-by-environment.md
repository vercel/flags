---
'@vercel/prepare-flags-definitions': minor
---

Key OIDC and connected-project entries of the generated `@vercel/flags-definitions` module by `<projectId>:<environment>` instead of the bare project id, using the `environment` of the fetched datafile. Revisions are per project, so a bundle built for one environment could be read by a process running in another. A datafile without an `environment` is skipped. SDK key entries and the file names in `snapshotsDir` are unchanged.

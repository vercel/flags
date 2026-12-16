---
'@vercel/prepare-flags-definitions': minor
---

Also key OIDC and connected-project entries of the generated `@vercel/flags-definitions` module by `<projectId>:<environment>`, using the `environment` of the fetched datafile. Revisions are per project, so a bundle built for one environment could be read by a process running in another. The bare project id key is still written for SDK versions that look up by project id alone, and both keys share one copy of the datafile. SDK key entries and the files in `snapshotsDir` are unchanged.

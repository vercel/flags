# @vercel/prepare-flags-definitions

## 0.9.0

### Minor Changes

- [#734](https://github.com/vercel/flags/pull/734) [`a20e978`](https://github.com/vercel/flags/commit/a20e978894cce20bcb2165e2720c4a08f044d593) Thanks [@luismeyer](https://github.com/luismeyer)! - Also key OIDC and connected-project entries of the generated `@vercel/flags-definitions` module by `<projectId>:<environment>`, using the `environment` of the fetched datafile. Revisions are per project, so a bundle built for one environment could be read by a process running in another. The bare project id key is still written for SDK versions that look up by project id alone, and both keys share one copy of the datafile. SDK key entries and the files in `snapshotsDir` are unchanged.

## 0.8.0

### Minor Changes

- [#658](https://github.com/vercel/flags/pull/658) [`10d7707`](https://github.com/vercel/flags/commit/10d77072248689897c3a1c750fc9d3f5f5994c76) Thanks [@AndyBitz](https://github.com/AndyBitz)! - Stop embedding `fetchedAt` in the generated `@vercel/flags-definitions` module and the datafile snapshots, so the output only changes when a datafile does and builds stay deterministic. Bundled definitions now have an unknown age in `@vercel/flags-core`.

## 0.7.0

### Minor Changes

- [#605](https://github.com/vercel/flags/pull/605) [`5f15ef3`](https://github.com/vercel/flags/commit/5f15ef38725c61c6f9ab2b5a63c3d6f24c634d8c) Thanks [@AndyBitz](https://github.com/AndyBitz)! - Add a `snapshotsDir` option that also writes each datafile as `<key>.json` for build tools to embed into functions

## 0.6.1

### Patch Changes

- [#553](https://github.com/vercel/flags/pull/553) [`bc7a562`](https://github.com/vercel/flags/commit/bc7a562ba33b369c94aee3b266f55e9f3a0c35f2) Thanks [@vincent-derks](https://github.com/vincent-derks)! - Skip connected projects whose definitions cannot be fetched instead of failing the build.

## 0.6.0

### Minor Changes

- [#540](https://github.com/vercel/flags/pull/540) [`1a38dee`](https://github.com/vercel/flags/commit/1a38dee43b41030496bd63290816e06e5d5890ae) Thanks [@vincent-derks](https://github.com/vincent-derks)! - Embed definitions for every project connected to the deployment's project. Remove the internal `flags:projectId=` environment option introduced in 0.5.0.

### Patch Changes

- [#511](https://github.com/vercel/flags/pull/511) [`3f925dc`](https://github.com/vercel/flags/commit/3f925dceacd7b66a90d932dfda0cb45c861c008a) Thanks [@luismeyer](https://github.com/luismeyer)! - Record `fetchedAt` when a datafile fetch completes and preserve it in generated flag definitions. Loading the bundle retains the original timestamp so the Flags SDK can determine its age.
  
  Expose optional `fetchedAt` metadata on datafiles. Record it for accepted live updates and preserve valid timestamps when loading provided or bundled definitions, without mutating the input.

## 0.5.0

### Minor Changes

- [#517](https://github.com/vercel/flags/pull/517) [`d03e4f6`](https://github.com/vercel/flags/commit/d03e4f63ed645339c6a3a312f26ee77eb4cf03ef) Thanks [@vincent-derks](https://github.com/vincent-derks)! - Embed definitions for `flags:projectId=<id>` connection strings found in the environment.

## 0.4.0

### Minor Changes

- [#421](https://github.com/vercel/flags/pull/421) [`d601dba`](https://github.com/vercel/flags/commit/d601dba20a6225c49617937ff11915374597bb48) Thanks [@luismeyer](https://github.com/luismeyer)! - Add fetch retries

## 0.3.0

### Minor Changes

- [#390](https://github.com/vercel/flags/pull/390) [`7b5ea9a`](https://github.com/vercel/flags/commit/7b5ea9a808dfd4155bd2bbf321c3b44ec730cda6) Thanks [@luismeyer](https://github.com/luismeyer)! - Add OIDC authentication support for Vercel Flags clients and generated flag definitions.

  `@vercel/flags-core` can now create clients without an SDK key and authenticate with a Vercel OIDC token, while still supporting SDK keys and connection strings. Bundled definitions can be looked up by SDK key hash or OIDC project ID.

  `@vercel/prepare-flags-definitions` now collects both SDK keys and `VERCEL_OIDC_TOKEN`, fetches definitions for each auth entry, deduplicates identical definitions across SDK keys and OIDC project IDs, and writes generated maps keyed by SDK key hash or project ID.

  `@flags-sdk/vercel` now supports provider data lookup for Vercel flag origins that do not include an SDK key, allowing OIDC-backed clients to resolve project metadata.

## 0.2.1

### Patch Changes

- b755ffe: Fix SDK key detection to avoid false positives with third-party identifiers.

  The SDK key validation now uses a regex to require the format `vf_server_*` or `vf_client_*` instead of accepting any string starting with `vf_`. This prevents false positives with third-party service identifiers that happen to start with `vf_` (e.g., Stripe identity flow IDs like `vf_1PyHgVLpWuMxVFx...`).

## 0.2.0

### Minor Changes

- 05a5ebf: accept userAgentSuffix instead of version
- 10c10b6: Return meaningful result from `prepareFlagsDefinitions` indicating whether definitions were created or skipped

## 0.1.0

### Minor Changes

- 96ba122: Initial release of `@vercel/prepare-flags-definitions`. Extracts the core flag definitions preparation logic from the Vercel CLI into a standalone, reusable package.

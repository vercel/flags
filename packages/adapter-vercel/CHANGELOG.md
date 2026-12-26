# @flags-sdk/vercel

## 1.6.4-standard.7

### Patch Changes

- Updated dependencies [[`9cc890d`](https://github.com/vercel/flags/commit/9cc890de572f9857ee3ff69ad83ae5a8ac6a9b96)]:
  - @vercel/flags-core@2.0.0-standard.7

## 1.6.4-standard.6

### Patch Changes

- Updated dependencies [[`3942a98`](https://github.com/vercel/flags/commit/3942a98e395ef79715ca689a2c83fe04188c0f90), [`dac0795`](https://github.com/vercel/flags/commit/dac079594ed043c76e67c40ebc96bb105c6e9183)]:
  - @vercel/flags-core@1.13.0-standard.6

## 1.6.4-standard.5

### Patch Changes

- Updated dependencies [[`30a3cad`](https://github.com/vercel/flags/commit/30a3cade2c6f0edd65d4560e6f1f40516abea8b4), [`a20e978`](https://github.com/vercel/flags/commit/a20e978894cce20bcb2165e2720c4a08f044d593)]:
  - @vercel/flags-core@1.13.0-standard.5

## 1.6.4-standard.4

### Patch Changes

- Updated dependencies [[`e27cc65`](https://github.com/vercel/flags/commit/e27cc651cca10a4086c40f767d06a6d2fb27f4e3)]:
  - @vercel/flags-core@1.13.0-standard.4

## 1.6.4-standard.3

### Patch Changes

- Updated dependencies [[`dd0be12`](https://github.com/vercel/flags/commit/dd0be1247f7dbb054e07e70107bc5871c1d8c4c5)]:
  - @vercel/flags-core@1.13.0-standard.3

## 1.6.4-standard.2

### Patch Changes

- Updated dependencies [[`b239270`](https://github.com/vercel/flags/commit/b23927078616026e17b628c1f7716bad0fea9a0f)]:
  - @vercel/flags-core@1.13.0-standard.2

## 1.6.4-standard.1

### Patch Changes

- Updated dependencies [[`7131284`](https://github.com/vercel/flags/commit/71312847a4f9648e40b7d8450675dd51c1949a28)]:
  - @vercel/flags-core@1.13.0-standard.1

## 1.6.4-standard.0

### Patch Changes

- Updated dependencies [[`71f490a`](https://github.com/vercel/flags/commit/71f490acca04b71e54ec9b7e592618b82f2a996a)]:
  - @vercel/flags-core@1.13.0-standard.0

## 1.6.5

### Patch Changes

- Updated dependencies [[`30a3cad`](https://github.com/vercel/flags/commit/30a3cade2c6f0edd65d4560e6f1f40516abea8b4), [`a20e978`](https://github.com/vercel/flags/commit/a20e978894cce20bcb2165e2720c4a08f044d593)]:
  - @vercel/flags-core@1.12.3

## 1.6.4

### Patch Changes

- Updated dependencies [[`d7bb636`](https://github.com/vercel/flags/commit/d7bb636efc36ff352f0a61060a09aadfdc77911d), [`301c9e0`](https://github.com/vercel/flags/commit/301c9e0418e7b8b5a6fab2c7e1908811e7c399d0)]:
  - @vercel/flags-core@1.12.2
  - flags@4.7.0

## 1.6.3

### Patch Changes

- Updated dependencies [[`8fe4ebd`](https://github.com/vercel/flags/commit/8fe4ebd6dc346187567e739ac8f1fd3878b77dc0), [`fc5318d`](https://github.com/vercel/flags/commit/fc5318d505a4fb47b2229aeaaecda78aa0cd2e92)]:
  - @vercel/flags-core@1.12.1

## 1.6.2

### Patch Changes

- Updated dependencies [[`8fa5ba8`](https://github.com/vercel/flags/commit/8fa5ba86c649f5514469785e513ffa50421df398), [`a9261aa`](https://github.com/vercel/flags/commit/a9261aa810297a8ca18b58722530b3ea57fcdabb)]:
  - @vercel/flags-core@1.12.0
  - flags@4.5.2

## 1.6.1

### Patch Changes

- [#602](https://github.com/vercel/flags/pull/602) [`75fa303`](https://github.com/vercel/flags/commit/75fa30380195fe70e29bc1aadb3e23d64def68af) Thanks [@luismeyer](https://github.com/luismeyer)! - `getProviderData` works before Vercel Flags is activated for a project in local development. When the project has no datafile yet, flags that use OIDC take the project from the `project_id` claim of the `VERCEL_OIDC_TOKEN` of `vercel env pull`, so Flags Explorer no longer fails until the first flag is created. Flags with an SDK key still throw.
- Updated dependencies [[`072184f`](https://github.com/vercel/flags/commit/072184fb820e977eecb70ebe833022af96326b73), [`9c5de4b`](https://github.com/vercel/flags/commit/9c5de4b87b22d7ffc22545dde51913d661b0b651)]:
  - @vercel/flags-core@1.11.1
  - flags@4.4.1

## 1.6.0

### Minor Changes

- [#539](https://github.com/vercel/flags/pull/539) [`24983f9`](https://github.com/vercel/flags/commit/24983f90eec9789fbed1a7a556d41070218aecb6) Thanks [@vincent-derks](https://github.com/vincent-derks)! - Prepare for upcoming Vercel Flags Project Connections with a new `projectId` option.

### Patch Changes

- Updated dependencies [[`24983f9`](https://github.com/vercel/flags/commit/24983f90eec9789fbed1a7a556d41070218aecb6)]:
  - @vercel/flags-core@1.11.0

## 1.5.4

### Patch Changes

- Updated dependencies [[`63d13be`](https://github.com/vercel/flags/commit/63d13be0193102a4f0cbcbf48e7f67efad96a462)]:
  - @vercel/flags-core@1.10.3

## 1.5.3

### Patch Changes

- Updated dependencies [[`5f738f0`](https://github.com/vercel/flags/commit/5f738f08f182838d0efb13fd3efb89751d48cb0a), [`e2a1a39`](https://github.com/vercel/flags/commit/e2a1a394e3de4b271c8305bae6cbcf053814ab70), [`c03fba8`](https://github.com/vercel/flags/commit/c03fba8c033bba8d7c9d54de3a94c2d20e38a257)]:
  - @vercel/flags-core@1.10.2
  - flags@4.4.0

## 1.5.2

### Patch Changes

- Updated dependencies [[`f02cc66`](https://github.com/vercel/flags/commit/f02cc661a8364aa54994d8ce324bf74dd628d6af)]:
  - @vercel/flags-core@1.10.1

## 1.5.1

### Patch Changes

- Updated dependencies [[`941e71d`](https://github.com/vercel/flags/commit/941e71df674db21a28262cfe30f2048d7a64b3b1), [`3f925dc`](https://github.com/vercel/flags/commit/3f925dceacd7b66a90d932dfda0cb45c861c008a), [`3f925dc`](https://github.com/vercel/flags/commit/3f925dceacd7b66a90d932dfda0cb45c861c008a), [`1a38dee`](https://github.com/vercel/flags/commit/1a38dee43b41030496bd63290816e06e5d5890ae), [`571141d`](https://github.com/vercel/flags/commit/571141da0e2a224e24e45c088c249a382fbde9b5)]:
  - @vercel/flags-core@1.10.0

## 1.5.0

### Minor Changes

- [#517](https://github.com/vercel/flags/pull/517) [`d03e4f6`](https://github.com/vercel/flags/commit/d03e4f63ed645339c6a3a312f26ee77eb4cf03ef) Thanks [@vincent-derks](https://github.com/vincent-derks)! - Accept `flags:projectId=<id>` connection strings.

- [#537](https://github.com/vercel/flags/pull/537) [`c49aab6`](https://github.com/vercel/flags/commit/c49aab65a8d5f4327552c18179b3f8d761b0f53e) Thanks [@dferber90](https://github.com/dferber90)! - Allow progressive rollouts to end at a configurable percentage using `finalPromille` (for example, `50_000` for 50%). Rollouts without this field continue to end at 100%.

### Patch Changes

- [#396](https://github.com/vercel/flags/pull/396) [`c3026fe`](https://github.com/vercel/flags/commit/c3026fe78b527f8c4300f444751ef4f9325db50e) Thanks [@Nexory](https://github.com/Nexory)! - fix(typed-emitter): clean up empty Set from Map on last off() call
- Updated dependencies [[`d03e4f6`](https://github.com/vercel/flags/commit/d03e4f63ed645339c6a3a312f26ee77eb4cf03ef), [`c49aab6`](https://github.com/vercel/flags/commit/c49aab65a8d5f4327552c18179b3f8d761b0f53e), [`c3026fe`](https://github.com/vercel/flags/commit/c3026fe78b527f8c4300f444751ef4f9325db50e)]:
  - @vercel/flags-core@1.9.0

## 1.4.10

### Patch Changes

- Updated dependencies [[`c43b9d9`](https://github.com/vercel/flags/commit/c43b9d9076009a6a70ca2de55020ebcb15b1a4cc), [`7027cb2`](https://github.com/vercel/flags/commit/7027cb271183566ee224c6a96d36cb12ce7cf2fa)]:
  - @vercel/flags-core@1.8.3

## 1.4.9

### Patch Changes

- Updated dependencies [[`4848877`](https://github.com/vercel/flags/commit/4848877ca60c8595745b7759e351e936d7fe5889), [`186ea50`](https://github.com/vercel/flags/commit/186ea5092b22cd3eadf136824ecb2d7293a047fd)]:
  - @vercel/flags-core@1.8.2

## 1.4.8

### Patch Changes

- [#486](https://github.com/vercel/flags/pull/486) [`c9d2811`](https://github.com/vercel/flags/commit/c9d28116ebca661f4e3c73f301d4b2d35310c823) Thanks [@dferber90](https://github.com/dferber90)! - Implement the `experimental_reportOverride` adapter hook to forward override
  values to the underlying Vercel Flags client.
  
  This API is not supported for general use yet. Do not use it unless Vercel has
  explicitly enabled it for you.
- Updated dependencies [[`c9d2811`](https://github.com/vercel/flags/commit/c9d28116ebca661f4e3c73f301d4b2d35310c823), [`c9d2811`](https://github.com/vercel/flags/commit/c9d28116ebca661f4e3c73f301d4b2d35310c823), [`e0eebe6`](https://github.com/vercel/flags/commit/e0eebe6fbc296636761eb3dc31f2c4be01a398bf)]:
  - flags@4.3.1
  - @vercel/flags-core@1.8.1

## 1.4.7

### Patch Changes

- Updated dependencies [[`cc8c266`](https://github.com/vercel/flags/commit/cc8c26648cb499a2c191c58a5354d5da5d359dcd)]:
  - @vercel/flags-core@1.8.0

## 1.4.6

### Patch Changes

- Updated dependencies [[`ceb1519`](https://github.com/vercel/flags/commit/ceb15198f73a973ac559648b8d978c23d23ef0c5)]:
  - @vercel/flags-core@1.7.1

## 1.4.5

### Patch Changes

- Updated dependencies [[`50b1aa4`](https://github.com/vercel/flags/commit/50b1aa4f9614b8e78f76cc9e3ae539e58a46fa7e)]:
  - @vercel/flags-core@1.7.0

## 1.4.4

### Patch Changes

- Updated dependencies [[`9dff590`](https://github.com/vercel/flags/commit/9dff590bd5628bd93098637c2e9b3d1a043e4d4b)]:
  - @vercel/flags-core@1.6.0

## 1.4.3

### Patch Changes

- Updated dependencies [[`f60c99d`](https://github.com/vercel/flags/commit/f60c99d70741e5e8e5af0a069deaf34a3129a27e)]:
  - @vercel/flags-core@1.5.2

## 1.4.2

### Patch Changes

- [#402](https://github.com/vercel/flags/pull/402) [`2cb0b49`](https://github.com/vercel/flags/commit/2cb0b49698019779859181f7825b0956bf7e629a) Thanks [@dferber90](https://github.com/dferber90)! - Calling `vercelAdapter()` multiple times now returns the same adapter instance instead of creating a new one each time, which improves performance and memory usage.

## 1.4.1

### Patch Changes

- Updated dependencies [[`b0150af`](https://github.com/vercel/flags/commit/b0150af9c8190f0db0efc25409fab89769cab6a7)]:
  - @vercel/flags-core@1.5.1

## 1.4.0

### Minor Changes

- [#385](https://github.com/vercel/flags/pull/385) [`201f9d5`](https://github.com/vercel/flags/commit/201f9d5988d7fc307511e35638e66769d38cedb3) Thanks [@dferber90](https://github.com/dferber90)! - Reduces overhead when evaluating multiple flags via `evaluate()` or `precompute()` by using new bulk evaluation capabilities of `@vercel/flags-core`.

- [#390](https://github.com/vercel/flags/pull/390) [`7b5ea9a`](https://github.com/vercel/flags/commit/7b5ea9a808dfd4155bd2bbf321c3b44ec730cda6) Thanks [@luismeyer](https://github.com/luismeyer)! - Add OIDC authentication support for Vercel Flags clients and generated flag definitions.

  `@vercel/flags-core` can now create clients without an SDK key and authenticate with a Vercel OIDC token, while still supporting SDK keys and connection strings. Bundled definitions can be looked up by SDK key hash or OIDC project ID.

  `@vercel/prepare-flags-definitions` now collects both SDK keys and `VERCEL_OIDC_TOKEN`, fetches definitions for each auth entry, deduplicates identical definitions across SDK keys and OIDC project IDs, and writes generated maps keyed by SDK key hash or project ID.

  `@flags-sdk/vercel` now supports provider data lookup for Vercel flag origins that do not include an SDK key, allowing OIDC-backed clients to resolve project metadata.

### Patch Changes

- Updated dependencies [[`201f9d5`](https://github.com/vercel/flags/commit/201f9d5988d7fc307511e35638e66769d38cedb3), [`4d90e91`](https://github.com/vercel/flags/commit/4d90e912a4d7c9d4ef986d5e8dc609c30b203242), [`bd4d01a`](https://github.com/vercel/flags/commit/bd4d01a9b2b5d70bf7ae62cda645d8cd7292ad83), [`7b5ea9a`](https://github.com/vercel/flags/commit/7b5ea9a808dfd4155bd2bbf321c3b44ec730cda6)]:
  - @vercel/flags-core@1.5.0

## 1.3.0

### Minor Changes

- 80dcdad: Add progressive rollout outcome

### Patch Changes

- Updated dependencies [80dcdad]
  - @vercel/flags-core@1.4.0

## 1.2.1

### Patch Changes

- Updated dependencies [b755ffe]
  - @vercel/flags-core@1.3.1

## 1.2.0

### Minor Changes

- 4446057: Support JSON flag values in addition to boolean, string, and number

### Patch Changes

- Updated dependencies [4446057]
  - @vercel/flags-core@1.3.0

## 1.1.1

### Patch Changes

- b81963d: Loosen the type restrictions on the `Evaluation` type as the previous implementation would only work with `interface` but not with `type` that lead to an accidental breaking change.
- Updated dependencies [b81963d]
  - @vercel/flags-core@1.2.1

## 1.1.0

### Minor Changes

- 64619d7: Allow specifying entities type when creating clients

  You can now create clients while specifying the entities type:

  ```ts
  type Entities = { user: { id: string; name?: string } };
  const client = createClient<Entities>("");
  client.evaluate("flagKey", undefined, { user: { id: "" } }); // uses Entities type for context
  ```

  You can still narrow the entities type when evaluating flags:

  ```ts
  client.evaluate<{ user: { id: string; name: string } }>(
    "flagKey",
    false,
    { user: { id: "", name: "" } } // uses custom entities type
  );
  ```

### Patch Changes

- Updated dependencies [64619d7]
- Updated dependencies [4a5f56a]
  - @vercel/flags-core@1.2.0

## 1.0.3

### Patch Changes

- Updated dependencies [dd1396e]
  - flags@4.0.5
  - @vercel/flags-core@1.1.1

## 1.0.2

### Patch Changes

- 689b157: Move `@vercel/flags-core` from peerDependency to regular dependency. It is no longer necessary to install `@vercel/flags-core` for the common use case.

  If your app does not use `@vercel/flags-core` directly, you can remove it from your dependencies and do not need to make any code changes.

  In case your app imports `@vercel/flags-core` directly, you should pass your instance of the Vercel Flags client to avoid having multiple instances.

  ```ts
  import { createClient } from "@vercel/flags-core";
  import { createVercelAdapter } from "@flags-sdk/vercel";

  const vercelFlagsClient = createClient(process.env.FLAGS);
  const vercelAdapter = createVercelAdapter(vercelFlagsClient);

  export const exampleFlag = flag({
    key: "example-flag",
    adapter: vercelAdapter(),
  });
  ```

- Updated dependencies [823bf78]
- Updated dependencies [a924044]
- Updated dependencies [722b0d0]
- Updated dependencies [b70c2ea]
  - @vercel/flags-core@1.1.0

## 1.0.1

### Patch Changes

- Updated dependencies [7d7719a]
  - @vercel/flags-core@1.0.1

## 1.0.0

### Major Changes

- c71729b: See http://vercel.com/docs/flags/vercel-flags for more information.

### Patch Changes

- Updated dependencies [795dfd4]
- Updated dependencies [c71729b]
  - flags@4.0.3
  - @vercel/flags-core@1.0.0

## 0.1.8

### Patch Changes

- Updated dependencies [620974c]
  - @vercel/flags-core@0.1.8

## 0.1.7

### Patch Changes

- Updated dependencies [43293a3]
  - @vercel/flags-core@0.1.7

## 0.1.6

### Patch Changes

- 5f3757a: drop tsconfig dependency
- Updated dependencies [5f3757a]
  - @vercel/flags-core@0.1.6
  - flags@4.0.2

## 0.1.5

### Patch Changes

- 6a7313a: publish cjs bundles besides esm
- Updated dependencies [6a7313a]
  - @vercel/flags-core@0.1.5

## 0.1.4

### Patch Changes

- Updated dependencies [df76e2c]
  - @vercel/flags-core@0.1.4

## 0.1.3

### Patch Changes

- Updated dependencies [9ecc4de]
  - @vercel/flags-core@0.1.3

## 0.1.2

### Patch Changes

- Updated dependencies [bfe9080]
  - @vercel/flags-core@0.1.2

## 0.1.1

### Patch Changes

- ff052f0: upgrade internal @vercel/edge-config dependency to v1.4.3
- Updated dependencies [ff052f0]
  - @vercel/flags-core@0.1.1

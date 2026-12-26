# @vercel/flags

## 5.0.0-standard.12

### Patch Changes

- [#800](https://github.com/vercel/flags/pull/800) [`6d6f7a7`](https://github.com/vercel/flags/commit/6d6f7a7b8d39735659d8b713220906f5b9564f49) Thanks [@dferber90](https://github.com/dferber90)! - Wait for a live Next.js request before flag evaluation. Reject flag evaluation in private cache scopes, even when the caller supplies a request.

## 5.0.0-standard.11

### Minor Changes

- [#795](https://github.com/vercel/flags/pull/795) [`0c728a4`](https://github.com/vercel/flags/commit/0c728a42a83f4721b46a07eb5307d43836a9e69d) Thanks [@dferber90](https://github.com/dferber90)! - TypeScript 7.1 can now check imports from `.flags` files without generated `.flags.d.ts` files.
  
  To enable the mapper, add `contentMappers` at the top level of `tsconfig.json`, outside `compilerOptions`:
  
  ```json
  {
    "contentMappers": [{ "package": "flags", "extensions": [".flags"] }]
  }
  ```
  
  Run `tsc --noEmit --runExternalCode`. Add `--runExternalCode` to the `tsc` commands you use locally and in CI. This option lets TypeScript run the mapper.
  
  The framework plugins still generate declarations by default. If your editor and all build checks support the mapper, keep the runtime plugin and disable declaration generation:
  
  - Next.js: `withFlags(config, { declarations: false })`
  - SvelteKit: `flags({ declarations: false })`
  
  Then delete the generated `.flags.d.ts` files and remove any separate `flags typegen` step.

### Patch Changes

- [#793](https://github.com/vercel/flags/pull/793) [`3cfffd4`](https://github.com/vercel/flags/commit/3cfffd41a6c1937032310cbd01d5af6eb9362b00) Thanks [@dferber90](https://github.com/dferber90)! - Share provider calls between concurrent flags and resolvers that call `evaluateProvider()`. Resolvers can still skip the provider or transform its result.

## 5.0.0-standard.10

### Patch Changes

- [#783](https://github.com/vercel/flags/pull/783) [`dac0795`](https://github.com/vercel/flags/commit/dac079594ed043c76e67c40ebc96bb105c6e9183) Thanks [@dferber90](https://github.com/dferber90)! - Combine concurrent flag calls that share a request, context and bulk provider. A single call uses the individual provider method without waiting for a batching timer.

- [#782](https://github.com/vercel/flags/pull/782) [`bf5a6ec`](https://github.com/vercel/flags/commit/bf5a6ece938d7d14d90265ab1d34a4f06c0a5354) Thanks [@dferber90](https://github.com/dferber90)! - Add a Vite plugin at `flags/tooling/vite` to compile `.flags` imports in Vite and Vitest.

- [#783](https://github.com/vercel/flags/pull/783) [`dac0795`](https://github.com/vercel/flags/commit/dac079594ed043c76e67c40ebc96bb105c6e9183) Thanks [@dferber90](https://github.com/dferber90)! - Reduce promise allocations in `evaluate()` when several flags share a bulk provider. Also avoid extra promises when reading the request scope in CommonJS builds.

- [#783](https://github.com/vercel/flags/pull/783) [`dac0795`](https://github.com/vercel/flags/commit/dac079594ed043c76e67c40ebc96bb105c6e9183) Thanks [@dferber90](https://github.com/dferber90)! - Share provider calls during concurrent flag evaluation with OpenTelemetry enabled. Keep a span and evaluation log for each flag. Reduce promises for cached datafile reads and schedule one usage flush per bulk evaluation.

- [#767](https://github.com/vercel/flags/pull/767) [`6a2e5d2`](https://github.com/vercel/flags/commit/6a2e5d2b406381485c266ef4344ec4d9540b6c2d) Thanks [@dferber90](https://github.com/dferber90)! - Export `ResolverParams<ProviderValue, Entities>` from `flags` so `.flags` resolvers can type the evaluation context and the result of `evaluateProvider()`.

## 5.0.0-standard.9

### Patch Changes

- [#772](https://github.com/vercel/flags/pull/772) [`e27cc65`](https://github.com/vercel/flags/commit/e27cc651cca10a4086c40f767d06a6d2fb27f4e3) Thanks [@dferber90](https://github.com/dferber90)! - Use the optional experimental_resolveBulkEvaluation method in evaluate() to share a Vercel provider read across flags with the same context. Each flag keeps its default value and exposure settings.

## 5.0.0-standard.8

### Minor Changes

- [#753](https://github.com/vercel/flags/pull/753) [`0437b89`](https://github.com/vercel/flags/commit/0437b8959bfdc9ed010dc0134b43e66eb73410a8) Thanks [@dferber90](https://github.com/dferber90)! - Use `flags/tooling/jest-transform` to import `.flags` files in Jest tests.

- [#752](https://github.com/vercel/flags/pull/752) [`51b5b74`](https://github.com/vercel/flags/commit/51b5b74765b1dbddd385bf816609ef3aef750a6a) Thanks [@dferber90](https://github.com/dferber90)! - Select named contexts and resolvers in `.flags` files. Pass a complete `evaluationContext` at the call site. Set `providerOptions` and `origin` per flag. Use `evaluateProvider()` in a resolver to read provider details on demand.

### Patch Changes

- [#760](https://github.com/vercel/flags/pull/760) [`532a2d5`](https://github.com/vercel/flags/commit/532a2d5a51c129d2296cd06230dd009619ffb809) Thanks [@dferber90](https://github.com/dferber90)! - Require a complete evaluation context when you pass an array of flags to evaluate().

- [#762](https://github.com/vercel/flags/pull/762) [`3f471ea`](https://github.com/vercel/flags/commit/3f471ea8c9155f5db2f4e94400aad93fcf669f8f) Thanks [@dferber90](https://github.com/dferber90)! - Use CommonJS sources, contexts and resolvers when Node.js exposes their exports under default.

- [#763](https://github.com/vercel/flags/pull/763) [`44b2ea5`](https://github.com/vercel/flags/commit/44b2ea50aba8f2dc3a3981352354a4b23492b587) Thanks [@dferber90](https://github.com/dferber90)! - Invalidate cached Jest transforms when a source, context or resolver moves.

- [#757](https://github.com/vercel/flags/pull/757) [`00f4b4c`](https://github.com/vercel/flags/commit/00f4b4c9637ea577229e8d38bce7689bb53e8676) Thanks [@dferber90](https://github.com/dferber90)! - Run `flags typegen` to import a public value type such as `CheckoutLayoutValue` from the `.flags` file that declares `checkoutLayout`. If a name is in use, the generator adds a leading underscore until the name is unique.

- [#761](https://github.com/vercel/flags/pull/761) [`ed1443f`](https://github.com/vercel/flags/commit/ed1443f4519a20cdee5fe9cd3ef1b5f66b7e4efd) Thanks [@dferber90](https://github.com/dferber90)! - Keep the declared source in the manifest when a flag selects a different context or clears its context.

- [#756](https://github.com/vercel/flags/pull/756) [`d826dfd`](https://github.com/vercel/flags/commit/d826dfd8e02673caebd97861f5f8526edd148206) Thanks [@dferber90](https://github.com/dferber90)! - Pass the flag key to each resolver so multiple flags can use one resolver.

## 5.0.0-standard.7

### Minor Changes

- [#741](https://github.com/vercel/flags/pull/741) [`dd0be12`](https://github.com/vercel/flags/commit/dd0be1247f7dbb054e07e70107bc5871c1d8c4c5) Thanks [@dferber90](https://github.com/dferber90)! - Call `flag.details()` to read the value and OpenFeature resolution details on the server. Use `ignoreOverrides: true` on regular calls, detailed reads or batch evaluations to skip SDK overrides. The Vercel provider includes the experiment assignment reason in OpenFeature flag metadata when available.

## 5.0.0-standard.6

### Minor Changes

- [#739](https://github.com/vercel/flags/pull/739) [`b239270`](https://github.com/vercel/flags/commit/b23927078616026e17b628c1f7716bad0fea9a0f) Thanks [@dferber90](https://github.com/dferber90)! - Use `providerOptions` on a TypeScript flag to pass settings to its provider. With the updated VercelProvider, set `providerOptions: { experimental_exposureLogging: false }` to report exposure separately when a user sees the treatment. This also suppresses automatic exposure reports for Toolbar overrides.

## 5.0.0-standard.5

### Minor Changes

- [#722](https://github.com/vercel/flags/pull/722) [`f9afba7`](https://github.com/vercel/flags/commit/f9afba76609adea35535a5c2bcee420f2adf567c) Thanks [@dferber90](https://github.com/dferber90)! - Add `additionalOptions: false` for flags whose value is always one of their `options`, in flags files and in `flag()`, as `additionalProperties: false` in JSON Schema. The declaration file of a flags file types such a flag as the union of the values of its options, e.g. `"control" | "express"` instead of `string`. The SDK checks each value, so the type holds: a value of the provider, of `decide` or of a precomputed code which is not an option is a `TYPE_MISMATCH`, and the flag returns its `defaultValue`. An override which is not an option is ignored, with a warning. `options` must not be empty, and `defaultValue` must be one of them. Objects compare with their keys in any order, also for the warning about a `defaultValue` which is not an option. `FlagValue<typeof flag>` gives the type of the value of a flag.

- [#721](https://github.com/vercel/flags/pull/721) [`3494e6a`](https://github.com/vercel/flags/commit/3494e6a3e81ccc1b33e9243dc86b2ad72ebf7bc3) Thanks [@dferber90](https://github.com/dferber90)! - Client code can import flags files. In the browser, each flag of a flags file is a stub with only its `key`, e.g. for `useFlag(showBanner.key)` in a client component. The key is the only data of a flag which goes into the bundle of the browser: all other data of the flag, and the name of the file, is private and stays on the server, also as comments. The module of the browser imports nothing, so the code of the sources and of the SDK stays on the server. A call of a stub throws with a clear message. `compileFlagsFile` of `flags/tooling` has the new option `target: 'server' | 'browser'`; `withFlags` uses it for the `browser` condition of Turbopack, and the Vite plugin of SvelteKit for the code which is not for SSR. A source module of a flags file which client code imports must not import `server-only`, because the server rendering of client components loads it.

- [#728](https://github.com/vercel/flags/pull/728) [`8cff3bd`](https://github.com/vercel/flags/commit/8cff3bd59f167bfaf79191eb3390c30462d911f4) Thanks [@dferber90](https://github.com/dferber90)! - `TypedInMemoryProvider` takes the settings of the Flags SDK as its second argument, e.g. `new TypedInMemoryProvider<typeof codeFlags>({ … }, { config: { reportValue: false } })`, so a provider whose resolvers report the values themselves needs no subclass. The README now says what goes into the evaluation context (derived values, no credentials; side effects in the provider; separate sources for expensive values), and that the literal keys of the declaration files give each flag its own type: a parameter which accepts other flags uses `Flag<…>` or `AnyFlag`, which `flags` now exports.

- [#723](https://github.com/vercel/flags/pull/723) [`1c2c687`](https://github.com/vercel/flags/commit/1c2c687a6d03e43df5011df958658b5fe7cb61d9) Thanks [@dferber90](https://github.com/dferber90)! - Add `schema` for `json` flags, in flags files and in `flag()`: a subset of JSON Schema with `type`, `enum`, `const`, `items`, `properties`, `required`, `additionalProperties`, `anyOf` and `description`. The declaration file of a flags file types the flag from its schema, e.g. `readonly string[]` for `{ type: "array", items: { type: "string" } }`, or `"base" | "standard" | null` for `{ enum: ["base", "standard", null] }`. The SDK checks each value: a value of the provider or of `decide` which does not fit is a `TYPE_MISMATCH`, and the flag returns its `defaultValue`; an override which does not fit is ignored, with a warning. `defaultValue` and `options` must fit the schema. Another keyword, or a schema on a flag which is not `json`, is an error. `flags` exports the types `JsonSchema` and `JsonSchemaType`.

- [#724](https://github.com/vercel/flags/pull/724) [`14d1250`](https://github.com/vercel/flags/commit/14d12507cca8965fb72de6f2759fdde080a97dc9) Thanks [@dferber90](https://github.com/dferber90)! - Add `TypedInMemoryProvider`, an OpenFeature provider whose resolvers in code decide the flags of a flags file. Flags which code decides can now be declared in a flags file too, so that the flags files list all flags of an application: `new TypedInMemoryProvider<typeof codeFlags>({ 'qa-tester': (context) => … })` in the source module of the flags file. TypeScript requires a resolver for each flag, by its key, checks the type of each value, and types the evaluation context of each resolver. A resolver is a value, or a function of the evaluation context, also async. A flag without a resolver is `FLAG_NOT_FOUND`, and an error of a resolver is `GENERAL`, so the flag returns its `defaultValue`. The declaration files of flags files now give the key of each flag as a literal type: `FlagOfSource` has a third, optional type parameter for it. Run `npx flags typegen` to update the declaration files.

- [#661](https://github.com/vercel/flags/pull/661) [`301c9e0`](https://github.com/vercel/flags/commit/301c9e0418e7b8b5a6fab2c7e1908811e7c399d0) Thanks [@luismeyer](https://github.com/luismeyer)! - Experimental: precompute can sign with a key derived from `VERCEL_PROJECT_KEY`.
  
  This only takes effect when Vercel provides `VERCEL_PROJECT_KEY` to a deployment, which currently requires an internal Vercel flag to be enabled for the team. Without it, nothing changes: precompute falls back to `VERCEL_DEPLOYMENT_KEY` as before, and a `secret`, `FLAGS_SECRET` or `FLAGS_PRECOMPUTE_SECRET` still wins over both. The behavior may change and is not documented yet.

## 5.0.0-standard.4

### Minor Changes

- [#720](https://github.com/vercel/flags/pull/720) [`e55f092`](https://github.com/vercel/flags/commit/e55f0927b45a1ffc96697f9166c068c31f356de7) Thanks [@dferber90](https://github.com/dferber90)! - Replace the flag type `object` with `json`, for each JSON value: an object, an array, `null`, or a value of more than one type, e.g. `number | null`. The types now have the names of JSON, as in JSON Schema, so that they are the same in each language: `boolean`, `string`, `number` and `json`. A provider evaluates `json` flags with `resolveObjectEvaluation`; without a `defaultValue`, the provider gets `null`. An object or an array works with the OpenFeature SDKs of each language; `null` or a primitive as the value itself does not work in Python. The type `object` is an error, with the hint to use `json`. The declaration files of flags files type `json` flags as `Json`, which `flags` exports. In flags files, an option of a `json` flag needs `{ value: … }` only when its value is an object, e.g. `options: [null, 10, 20]`.

## 5.0.0-standard.3

### Minor Changes

- [#696](https://github.com/vercel/flags/pull/696) [`7a6c172`](https://github.com/vercel/flags/commit/7a6c172d2a0c3bd2c31bcffd860ba9c6c5748a4c) Thanks [@dferber90](https://github.com/dferber90)! - Add `getManifest()` to `flags/manifest`. It gives the manifest of the flags to server code, e.g. to a page which shows the flags for debugging, in each framework. It imports the flags modules, the flags files and the source modules, and evaluates no flag. The build plugin of the framework gives the list of the modules through the new replaceable module `flags/modules`, as it does for `flags/framework`: `withFlags` points it to `@flags-sdk/next/modules`, which its loader fills, and `flags()` of SvelteKit to its virtual module `virtual:flags-sdk/modules`, which follows the files in `vite dev`. Without a plugin, `getManifest()` throws. `getManifest` and `loadManifest` of `@flags-sdk/next/manifest` are deprecated names of it.

- [#705](https://github.com/vercel/flags/pull/705) [`ea82000`](https://github.com/vercel/flags/commit/ea820001a11125ab372b3cf694151fd05e11d20e) Thanks [@dferber90](https://github.com/dferber90)! - The Flags SDK has no adapters: each flag has a source, whose OpenFeature provider evaluates it. `flag()` throws for a flag without a source, and for a flag with `adapter` or `identify`. `getEvaluationContext` of the source replaces `identify`, and a source module which exports `provider = new VercelProvider()` of `@vercel/flags-core/openfeature` replaces `adapter: vercelAdapter()`. A `decide` function stays for a flag with a source: it replaces the provider, and gets the evaluation context as `entities`, and the headers and the cookies of the request. `flag.run()`, `flag.identify`, `flag.decide`, `flag.adapter`, the `bulkDecide` of `evaluate()`, and the types `Adapter` and `Identify` are removed. The adapter packages (`@flags-sdk/vercel` and the others) are for flags v4.

- [#695](https://github.com/vercel/flags/pull/695) [`71f490a`](https://github.com/vercel/flags/commit/71f490acca04b71e54ec9b7e592618b82f2a996a) Thanks [@dferber90](https://github.com/dferber90)! - Sources use OpenFeature providers. A source module exports `provider` instead of `adapter`, e.g. `export const provider = new VercelProvider()` of `@vercel/flags-core/openfeature`, and `defineSource` takes `{ provider, getEvaluationContext }`. The provider receives the result of `getEvaluationContext` as the evaluation context, and evaluates a flag with the method of its type (`resolveBooleanEvaluation`, `resolveStringEvaluation`, …). A flag with a source and without `type` is a boolean flag, and a `defaultValue` or an option of another type throws when the flag is declared. The SDK initializes each provider one time, shares concurrent initializations, tries again after a failure, and not after `PROVIDER_FATAL`. An error code of the provider, an error, or a value of another type makes the flag return its `defaultValue`, or throw a `FlagEvaluationError` without one. The provider types (`Provider`, `EvaluationContext`, …) are the SDK's own, and fit the providers of `@openfeature/server-sdk`, which is not a dependency. Flags without a source keep their adapters. A source can have an `origin` (a URL, an object such as `{ provider: 'vercel', projectId }`, or a function of the flag key), exported from the source module: Flags Explorer links its flags to it, and the manifest has it in the entry of the source, or in each definition for an origin of each flag. The result of `getEvaluationContext` keeps its own type with `undefined` values, and the provider receives it without them (`OpenFeatureContext<C>`); a function or an object with methods in it is a type error. A provider can have `config: { reportValue: false }` and `experimental_reportOverride`, as adapters do.

### Patch Changes

- [#695](https://github.com/vercel/flags/pull/695) [`71f490a`](https://github.com/vercel/flags/commit/71f490acca04b71e54ec9b7e592618b82f2a996a) Thanks [@dferber90](https://github.com/dferber90)! - An override applies only for a key which the override token has. Before, a valid token for one flag also overrode a flag whose key is a property of `Object.prototype`, e.g. `constructor` or `toString`, with the inherited value.

## 5.0.0-standard.2

### Minor Changes

- [#688](https://github.com/vercel/flags/pull/688) [`9bf062b`](https://github.com/vercel/flags/commit/9bf062b8d42a4b02dffd2a8335ecb6cf15f2fc59) Thanks [@dferber90](https://github.com/dferber90)! - Add the input of a call. `flag({ input })` and `evaluate(flags, { input })` give an input to the source of the flag, and `getEvaluationContext({ request, input })` receives it. The type of `input` in `getEvaluationContext` sets the input of the flags of the source: if it can not be `undefined`, each call must give it, and the flag can not be precomputed. `evaluate()` takes one input, which must fit the input of each flag. The SDK calls `getEvaluationContext` one time for each request, source and input: plain data is compared by its content, other inputs by identity. The options can also contain the `request`, e.g. `flag({ input, request })` in the Pages Router.

- [#690](https://github.com/vercel/flags/pull/690) [`fcceb8e`](https://github.com/vercel/flags/commit/fcceb8e07885cd227e1e79934ab6f70846196b11) Thanks [@dferber90](https://github.com/dferber90)! - Add flags files. A file `*.flags` declares flags as data: `source <name>` names the source module `flags/sources/<name>.ts`, and `flag <name> { … }` declares a flag with a JSON5 body (`key`, `source`, `description`, `type`, `defaultValue`, `options`). A flag without `type` is a boolean flag: the type is never inferred from `defaultValue` or `options`. `withFlags` compiles flags files with a Turbopack loader, and the Vite plugin of SvelteKit with a transform, into modules with `flag()`. The plugins write a declaration file next to each flags file (`shop.flags.d.ts`), with the value type and the input of the source of each flag (`FlagOfSource`). An error in a flags file fails the build with its line and column. The manifest has the flags of the flags files. `flags/tooling` exports `compileFlagsFile`, `parseFlagsFile` and the functions for the declaration files. `flag()` takes an optional `type`, which the manifest uses before it infers the type.

- [#692](https://github.com/vercel/flags/pull/692) [`c13512b`](https://github.com/vercel/flags/commit/c13512bf3842e2125e9a39faab232c7d6f3e6d33) Thanks [@dferber90](https://github.com/dferber90)! - Add `flags/register`, which lets Node.js load flags files without a bundler, e.g. `tsx --import flags/register scripts/generate.ts` or `node --import flags/register …` (Node.js 20.6 or newer). It works for `import` and for `require()`, in ES module and in CommonJS packages. A source module which an ES module imports as CommonJS (`{ default, 'module.exports' }`, e.g. compiled by `tsx` in a CommonJS package) is now a valid source, in `flag()` and in the manifest. `compileFlagsFile` takes `format: 'commonjs'`.

- [#691](https://github.com/vercel/flags/pull/691) [`7fabc08`](https://github.com/vercel/flags/commit/7fabc08dbceef073191bac88364aff8948d9a111) Thanks [@dferber90](https://github.com/dferber90)! - Add the command `flags typegen`. It writes the declaration file of each flags file (`shop.flags.d.ts`) and removes those whose flags file is gone, without a build. `flags typegen --check` writes nothing and fails if a declaration file is not up to date, e.g. in CI. `flags typegen --resolve` resolves the merge conflicts of declaration files: after a merge or a rebase stops, it writes each declaration file with a conflict again from its flags file, if the flags file has no conflict, and stages it. Projects commit the declaration files, so that the type check works in a new clone, in CI and for agents. The header of each declaration file names the command. `flags/tooling` exports `generateFlagsFileTypes` and `resolveFlagsFileTypeConflicts`.

- [#689](https://github.com/vercel/flags/pull/689) [`f36fe2f`](https://github.com/vercel/flags/commit/f36fe2f2f6b73da9680d2f35fce08f66076c9c97) Thanks [@dferber90](https://github.com/dferber90)! - Add source modules. A file `flags/sources/<name>.ts`, in the directory of the application or in `src`, is a source: it exports `adapter` and, if necessary, `getEvaluationContext`. A flag imports the module and gets it as its source: `import * as shop from './flags/sources/shop'` and `flag({ key, source: shop })`. The types of the evaluation context and of the input come from the module. The plugins of Next.js and SvelteKit find the source modules with the flags modules, and the manifest lists the sources by the names of their files, e.g. `"sources": { "shop": { "module": "flags/sources/shop.ts" } }`, and gives each flag the name of its source. Two source modules with the same name fail the build, and a source module with other exports fails the manifest. `defineSource()` still creates a source in code, without a name in the manifest.

- [#687](https://github.com/vercel/flags/pull/687) [`91441d3`](https://github.com/vercel/flags/commit/91441d31ee0d451814a7f19f3f6ef7b135ce7447) Thanks [@dferber90](https://github.com/dferber90)! - Add sources. `defineSource({ adapter, getEvaluationContext? })` combines an adapter with the function which creates its evaluation context, and `flag({ key, source })` evaluates a flag with them. The SDK calls `getEvaluationContext({ request })` one time for each request and source, and the adapter receives the evaluation context as `entities`. `evaluate()` batches the flags of a source through `bulkDecide`, also without an `adapterId`. When `getEvaluationContext` throws, the flags of the source return their `defaultValue`, and overrides still apply. A flag with a source has no `adapter` and no `identify`. Flags with `adapter` and `identify` work as before.

### Patch Changes

- [#693](https://github.com/vercel/flags/pull/693) [`616a4ab`](https://github.com/vercel/flags/commit/616a4ab19970a7c0949c1ce7b7b4cef1f045608a) Thanks [@dferber90](https://github.com/dferber90)! - `flags/register` gives the same module namespace as a bundler. `import` of a flags file now always gets an ES module, also in a CommonJS package, so the namespace has no `default`. The CommonJS output of `compileFlagsFile` (for `require()`) sets `__esModule` and assigns the exports in the order of their names, as in the namespace of an ES module. Before, `import * as flags` of a flags file under `tsx` in a CommonJS package had an extra `default` and the flags in the order of the file, so `Object.values(flags)` gave other precompute codes than the bundled application.

- [#702](https://github.com/vercel/flags/pull/702) [`c8dea80`](https://github.com/vercel/flags/commit/c8dea805243ac76e3edd089c2a2d663c61c35b4e) Thanks [@dferber90](https://github.com/dferber90)! - Flags files: a flag can have the name `flag`, `source_0` or `FlagOfSource`. Before, the compiled module and the declaration file used these names for their imports, and did not compile. A flag named `eval` or `arguments` is now an error in the flags file, because a module can not declare these names.

- [#700](https://github.com/vercel/flags/pull/700) [`14bbb46`](https://github.com/vercel/flags/commit/14bbb46fb1ee358d35cf34d14519bd84960807aa) Thanks [@dferber90](https://github.com/dferber90)! - `createHandle({ secret })` of SvelteKit checks the override cookies of a request with its `secret` again, before `FLAGS_SECRET`. Since the one runtime of v5, the overrides were read with `FLAGS_SECRET` only, so a cookie for that key was accepted although the hook has another secret. `runtime.onInvoke(request, next, { secret })` gives a request its secret for the overrides, in its own state of the request: no value, evaluation context or override which the request accepted with another key is used. `getOverrides(cookie, secret)` takes the secret before `FLAGS_SECRET`, and `getEvaluatedFlagValues(request, { secret })` reads the values of that state.

## 5.0.0-standard.1

### Minor Changes

- [#655](https://github.com/vercel/flags/pull/655) [`c3b56fd`](https://github.com/vercel/flags/commit/c3b56fd01e47719ac5ed99b52685751e0ba0f421) Thanks [@dferber90](https://github.com/dferber90)! - Read the overrides also from the cookie `flag-overrides`, the cookie of the standard. The SDK still reads `vercel-flag-overrides`, the cookie of v4. If both are set, `flag-overrides` wins, and the overrides of the two cookies are not merged.

- [#653](https://github.com/vercel/flags/pull/653) [`13465b9`](https://github.com/vercel/flags/commit/13465b925bbdbf33014d41efc8819ed779eaf1fd) Thanks [@dferber90](https://github.com/dferber90)! - Add flags modules: each export of a module whose name ends in `.flags.ts` (or `.flags.js`, `.flags.tsx`, …) is a flag. The new `flags/manifest` creates the manifest of the flags from these modules (`createManifest`, `validateFlagsManifest`), and `flags/tooling` has the functions for build plugins (`isFlagsModuleName`, `findFlagsModules`, `createFlagsModulesIndex`, `watchFlagsModules`, `writeManifestFromBuild`). The plugins find the flags modules by their name, and skip `node_modules`, the output of builds, hidden directories and symbolic links. Two files of one flags module in one directory, e.g. `shop.flags.ts` and `shop.flags`, fail the build.

- [#654](https://github.com/vercel/flags/pull/654) [`af54755`](https://github.com/vercel/flags/commit/af547550da32650053c82f1f9a291ecdd0a36dc3) Thanks [@dferber90](https://github.com/dferber90)! - Add the runtime of the SDK, one for all frameworks. `runtime.onInvoke(request, next)` of the new `flags/runtime` gives the flags of a request its state, for frameworks with a middleware which wraps the handler. A flag gets its request from the call, then from `runtime.onInvoke`, then from the framework binding. Each request has one state: the cache of the flag values, the argument of `identify`, the overrides, and the cache of `dedupe`. The types `FlagsRequest` and `FlagsRequestInit` describe the request.

## 5.0.0-standard.0

### Major Changes

- [#639](https://github.com/vercel/flags/pull/639) [`81b4fdf`](https://github.com/vercel/flags/commit/81b4fdf75c26f8836a24844efe81e3412b296c15) Thanks [@dferber90](https://github.com/dferber90)! - The Flags SDK is framework-neutral. `flag()`, `evaluate()`, `dedupe()`, `clearDedupeCacheForCurrentRequest()`, `precompute()`, `generatePermutations()` and `getPrecomputed()` come from `flags`. `flags/next` and `flags/sveltekit` are removed.
  
  A framework gives the SDK the current request through its build plugin, which points the alias `flags/framework` to the binding of the framework:
  
  - Next.js: `withFlags` of `@flags-sdk/next/plugin` in `next.config.ts`. Only Turbopack is supported, and Next.js 16 is the minimum.
  - SvelteKit: `flags()` of `@flags-sdk/sveltekit/vite` in `vite.config.ts`. The binding reads the request with `getRequestEvent()` of `$app/server`, so SvelteKit 2.20 is the minimum, and `createHandle` is optional.
  
  Without a plugin, pass the request as before, e.g. `flag(request)` in the Pages Router or `precompute(flags, request)`; `precompute()` now takes an optional request.
  
  The rules of `flags/next` apply to all frameworks. For SvelteKit, this changes: a flag returns its `defaultValue` when `decide` throws or returns `undefined`, the cache of a request is per flag and entities, `identify` runs for each evaluation, `reportValue: false` is respected, and `evaluate()` supports `bulkDecide` of adapters.
  
  New for framework packages: the types `FrameworkBinding` and `FrameworkRequest`, and `getEvaluatedFlagValues(request?)`, the values which a request evaluated.
  
  Without a secret argument, the helpers `encryptFlagValues`, `decryptFlagValues`, `encryptOverrides`, `decryptOverrides`, `encryptFlagDefinitions`, `decryptFlagDefinitions`, `createAccessProof`, `verifyAccessProof` and `verifyAccess` read `FLAGS_SECRET` also from the environment of the framework, e.g. `$env` of SvelteKit during `vite dev`.

## 4.7.0

### Minor Changes

- [#661](https://github.com/vercel/flags/pull/661) [`301c9e0`](https://github.com/vercel/flags/commit/301c9e0418e7b8b5a6fab2c7e1908811e7c399d0) Thanks [@luismeyer](https://github.com/luismeyer)! - Experimental: precompute can sign with a key derived from `VERCEL_PROJECT_KEY`.

  This only takes effect when Vercel provides `VERCEL_PROJECT_KEY` to a deployment, which currently requires an internal Vercel flag to be enabled for the team. Without it, nothing changes: precompute falls back to `VERCEL_DEPLOYMENT_KEY` as before, and a `secret`, `FLAGS_SECRET` or `FLAGS_PRECOMPUTE_SECRET` still wins over both. The behavior may change and is not documented yet.

## 4.6.1

### Patch Changes

- [#663](https://github.com/vercel/flags/pull/663) [`b17d23c`](https://github.com/vercel/flags/commit/b17d23ce55dcc573fd2926aa57857a461e7c968a) Thanks [@kassens](https://github.com/kassens)! - Stop a flag with an override cookie from aborting runtime prefetches in Next.js. With Cache Components and Partial Prefetching, the `vercel-flag-overrides` cookie is readable during the runtime prerender of a prefetch, and the check of the token against the clock aborted that prerender. `flags/next` now awaits `io()` of `next/cache` (Next.js 16.3.0 and later) before the check, so only the content which depends on the flag is left out of the prefetch.

## 4.6.0

### Minor Changes

- [#625](https://github.com/vercel/flags/pull/625) [`26a0150`](https://github.com/vercel/flags/commit/26a0150048b1ef52f82d9baf4368e0bd0eae2683) Thanks [@wbinnssmith](https://github.com/wbinnssmith)! - Add `setLoggerProvider` to emit OpenTelemetry `feature_flag.evaluation` log records for direct and bulk flag evaluations. Install `@opentelemetry/api-logs`, now an optional peer dependency, and pass a `LoggerProvider` to `setLoggerProvider` from `flags`.
  
  Each record includes `feature_flag.key`, and `feature_flag.result.variant` when the value matches exactly one labeled option. Failed evaluations include `error.type: general`. Flag values and evaluation context are not logged.

### Patch Changes

- [#638](https://github.com/vercel/flags/pull/638) [`446a639`](https://github.com/vercel/flags/commit/446a639421de0c629b8fae449dd719ed989aae90) Thanks [@AndyBitz](https://github.com/AndyBitz)! - In Next.js, a flag which falls back to its `defaultValue` now says so on its span. The `flag` span records `method: fallback` instead of `decided`. When the fallback follows an error thrown by `decide`, the span also records `error.type: general` and the status Error with the message of the error, while the flag still resolves to its `defaultValue`. When `bulkDecide` throws, the `batch` span records the error the same way. The `feature_flag.evaluation` log record of such a flag includes `error.type: general` and `feature_flag.result.reason: error`.
  
  Before, these spans had the status Ok and looked like successful decisions, so a failing provider was only visible in the logs.

- [#624](https://github.com/vercel/flags/pull/624) [`c1dae52`](https://github.com/vercel/flags/commit/c1dae524f97bf1ca72c2aebf5553815a96198baf) Thanks [@wbinnssmith](https://github.com/wbinnssmith)! - `flag` spans include the OpenTelemetry semantic convention attribute `feature_flag.key` next to `key`. When the evaluated value matches exactly one option that has a label, the span also includes that label as `feature_flag.result.variant`. Flag values are not added to spans. `batch` spans of bulk evaluations keep their aggregate attributes only.

## 4.5.3

### Patch Changes

- [#645](https://github.com/vercel/flags/pull/645) [`7905c9b`](https://github.com/vercel/flags/commit/7905c9b91ffb01cf897806180d61a5871cc962fe) Thanks [@dferber90](https://github.com/dferber90)! - Recheck the expiration of cached encrypted flag overrides on every use, and include the active secret in the cache identity so tokens stop working after expiration or secret rotation.

## 4.5.2

### Patch Changes

- [#631](https://github.com/vercel/flags/pull/631) [`a9261aa`](https://github.com/vercel/flags/commit/a9261aa810297a8ca18b58722530b3ea57fcdabb) Thanks [@dferber90](https://github.com/dferber90)! - `flags/next`: a flag inside a cache scope, e.g. `"use cache"` or `unstable_cache()`, now fails with a clear error: "A flag can not be evaluated inside a cache scope … Evaluate the flag outside of the cached function, and pass the value in as an argument." The error of Next.js is its `cause`. Before, it failed with the error of `headers()`. The SDK also uses `unstable_rethrow` of Next.js to recognize the internal errors of Next.js, e.g. of `redirect()`, which it must throw again. The peer dependency on `next` is now `>=15.0.0`, the first version with `unstable_rethrow`. Next.js 14 is out of support.

## 4.5.1

### Patch Changes

- [#608](https://github.com/vercel/flags/pull/608) [`e8d792f`](https://github.com/vercel/flags/commit/e8d792f2e1814430ff0dc24bbf8d93b5f3bf955d) Thanks [@reginaldalfret](https://github.com/reginaldalfret), [@dferber90](https://github.com/dferber90)! - Serialization of a flag with 252 or more options is now correct. Before this fix, option indices 252 to 255 were read back as `null`, `false`, `true`, or an unlisted value, and indices of 256 or more were truncated. These options now use the unlisted-value path, so their values are kept.

## 4.5.0

### Minor Changes

- [#586](https://github.com/vercel/flags/pull/586) [`3cc264b`](https://github.com/vercel/flags/commit/3cc264ba96b6005206fc1af3f06e9ddedb08841d) Thanks [@luismeyer](https://github.com/luismeyer)! - `encryptFlagValues` encrypts with the public key of Vercel when there is no `FLAGS_SECRET`, instead of throwing. In SvelteKit, `createHandle` and `encryptFlagValues` work without `FLAGS_SECRET` too: the flag values of a page are encrypted with the public key.
  
  This fallback is silent. Before, a secret which is `undefined` or empty (e.g. `encryptFlagValues(values, process.env.TYPO)`) threw an error. Now the values are encrypted with the public key, and `decryptFlagValues` can not read them, because only Vercel can decrypt them: it logs a warning and returns `undefined`.
  
  `decryptFlagValues`, `encryptFlagDefinitions` and `decryptFlagDefinitions` keep working only with a `FLAGS_SECRET`.
  
  The project of the host is also read from the OIDC token of the request (`x-vercel-oidc-token`), so a deployment which does not expose the system environment variables works too.

- [#589](https://github.com/vercel/flags/pull/589) [`e248a06`](https://github.com/vercel/flags/commit/e248a06422e0b183331f3ce4b699187163b6479a) Thanks [@luismeyer](https://github.com/luismeyer)! - `verifyAccess` accepts short-lived tokens which Vercel signs with Vercel KMS, so the Flags Discovery Endpoint (`/.well-known/vercel/flags`) works on Vercel without a `FLAGS_SECRET`. These tokens are signed by a separate Vercel KMS issuer, not the issuer of signed overrides.
  
  Proofs encrypted with the `FLAGS_SECRET` keep working exactly as before. Without a secret, `verifyAccess` now returns `false` for such a proof instead of throwing.
  
  When there is no secret and the host can not verify signed tokens (a self-hosted app, local development without `vercel env pull`, or a project which does not expose the system environment variables), `verifyAccess` logs a warning which names the fix.

- [#587](https://github.com/vercel/flags/pull/587) [`3b5d8ec`](https://github.com/vercel/flags/commit/3b5d8ec1e0055a2e6669fa4466a9e929db6dd5c6) Thanks [@luismeyer](https://github.com/luismeyer)! - Accept flag overrides which the Vercel Toolbar signs with Vercel KMS, so overrides work on Vercel without a `FLAGS_SECRET`.
  
  On Vercel, or locally after `vercel env pull`, the SDK verifies signed override tokens with the public keys of Vercel, which it keeps in memory. `decryptOverrides` accepts them too, for apps which read the cookie themselves. Tokens encrypted with the `FLAGS_SECRET` keep working exactly as before. The cookie is still `vercel-flag-overrides`.
  
  The host must know that it runs for a Vercel project. On Vercel, it reads the project from the [system environment variables](https://vercel.com/docs/environment-variables/system-environment-variables) (`VERCEL`, `VERCEL_PROJECT_ID`), or from the OIDC token of the request (`x-vercel-oidc-token`). With that token, a deployment also checks the team of a signed token. Locally, `vercel env pull` supplies the `VERCEL_OIDC_TOKEN`. SvelteKit also reads it from `$env` during `vite dev`.
  
  A signed token which the host can not use is ignored, with a warning which names the cause: the host can not verify signed tokens, the public keys do not load, or the token is for a different project or environment.
  
  Without a `FLAGS_SECRET`, a Next.js flag now ignores an overrides cookie which the host can not read (e.g. an encrypted cookie from before the secret was removed). Before, it threw `flags: Missing FLAGS_SECRET`.
  
  Add `signOverrides`, which asks Vercel to sign flag overrides for the project and the environment of the host, e.g. for end-to-end tests of a project without a `FLAGS_SECRET`. It uses the OIDC token of the host: of the request on a deployment, or the `VERCEL_OIDC_TOKEN` of `vercel env pull`.

- [#597](https://github.com/vercel/flags/pull/597) [`0d8720f`](https://github.com/vercel/flags/commit/0d8720f57a72e79ea6c6ecfce099899601dffd72) Thanks [@luismeyer](https://github.com/luismeyer)! - Precompute works on Vercel without a `FLAGS_SECRET`. When there is no secret, `precompute`, `serialize`, `deserialize`, `getPrecomputed` and `generatePermutations` (Next.js and SvelteKit) sign the code with a key derived from `VERCEL_DEPLOYMENT_KEY`, which Vercel sets for the build and for the runtime of a deployment.
  
  Each deployment has its own key, so a code is only valid inside the deployment which created it. Set `FLAGS_SECRET` or `FLAGS_PRECOMPUTE_SECRET`, or pass a secret, if a code must be valid in another deployment or project.
  
  The new variable `FLAGS_PRECOMPUTE_SECRET` sets a secret for precompute only. It is only used when there is no `FLAGS_SECRET`. The order is: a secret passed to the function, `FLAGS_SECRET`, `FLAGS_PRECOMPUTE_SECRET`, the key of the deployment, the public secret outside of Vercel. In SvelteKit, pass the same secret to `createHandle`, `precompute` and `generatePermutations`, or none to all of them.
  
  In the local development of a Vercel project (e.g. `next dev` or a local `next build && next start` after `vercel env pull`, which writes a `VERCEL_OIDC_TOKEN` for the environment `development`), these functions use a fixed, public secret when there is no other one. Anyone can create a code with it, so they warn one time when `NODE_ENV` is not `development`. Without such a token, e.g. on a custom host, they throw without a secret, as before.
  
  In a Turborepo task, a cache hit replays codes of another deployment, because `VERCEL_DEPLOYMENT_KEY` is not part of the hash of the task. Add `VERCEL_DEPLOYMENT_KEY` to the `env` of the task in `turbo.json`, or set `FLAGS_PRECOMPUTE_SECRET`.
  
  On Vercel without a secret and without `VERCEL_DEPLOYMENT_KEY` (a project which does not expose the system environment variables, or a build with `vercel build` which is deployed with `vercel deploy --prebuilt`), these functions throw as before.

### Patch Changes

- [#586](https://github.com/vercel/flags/pull/586) [`3cc264b`](https://github.com/vercel/flags/commit/3cc264ba96b6005206fc1af3f06e9ddedb08841d) Thanks [@luismeyer](https://github.com/luismeyer)! - Without a `FLAGS_SECRET`, `encryptFlagValues` no longer throws when the public key of Vercel does not load (e.g. the key host is down, or a request times out). It logs a warning, at most one time in 30 seconds, and returns an empty string, so the build or the render does not fail. The flag values are only for the Vercel Toolbar: the page has none until it renders again.
  
  `FlagValues` of `flags/react` renders nothing for an empty string. If you render the `script` tag with `data-flag-values` yourself, leave it out when the value is empty. In SvelteKit, `createHandle` already rendered the page without the flag values; `encryptFlagValues` of `flags/sveltekit` now returns an empty string too.
  
  `encryptFlagValues` still throws when there is neither a secret nor a project ID, when the project ID is too long, and when the secret is not valid. With a secret nothing changes.

## 4.4.1

### Patch Changes

- [#592](https://github.com/vercel/flags/pull/592) [`9c5de4b`](https://github.com/vercel/flags/commit/9c5de4b87b22d7ffc22545dde51913d661b0b651) Thanks [@luismeyer](https://github.com/luismeyer)! - `deserialize` and `getPrecomputed` now throw when a precompute code does not match the requested flags group, such as an empty-group code paired with a non-empty group (or the other way around). The `__no_flags__` sentinel is now only accepted when deserializing an empty flags array.

## 4.4.0

### Minor Changes

- [#570](https://github.com/vercel/flags/pull/570) [`c03fba8`](https://github.com/vercel/flags/commit/c03fba8c033bba8d7c9d54de3a94c2d20e38a257) Thanks [@kakadiadarpan](https://github.com/kakadiadarpan)! - Emit OpenTelemetry spans from the SvelteKit adapter when a tracer provider is set.

## 4.3.1

### Patch Changes

- [#486](https://github.com/vercel/flags/pull/486) [`c9d2811`](https://github.com/vercel/flags/commit/c9d28116ebca661f4e3c73f301d4b2d35310c823) Thanks [@dferber90](https://github.com/dferber90)! - Add the `experimental_reportOverride` adapter hook for observing values set by
  the Flags SDK override cookie.
  
  This API is not supported for general use yet. Do not use it unless Vercel has
  explicitly enabled it for you.

## 4.3.0

### Minor Changes

- [#452](https://github.com/vercel/flags/pull/452) [`58e1f5b`](https://github.com/vercel/flags/commit/58e1f5bcdf0dd3ef44ce689681882792b31851c4) Thanks [@luismeyer](https://github.com/luismeyer)! - Replace `@vercel/edge-config` with `@vercel/global-config`.

  Rename the Edge Config adapter package to `@flags-sdk/global-config` and rename repository-owned Edge Config files, exports, types, options, variables, and environment variables to Global Config.

  The previous Edge Config names remain available as deprecated aliases, and the previous environment variables are still honored as fallbacks, so existing code keeps working without changes.

## 4.2.4

### Patch Changes

- [#454](https://github.com/vercel/flags/pull/454) [`dcb74ff`](https://github.com/vercel/flags/commit/dcb74ff9389f93f6d808c674c855ee2e805b4402) Thanks [@dferber90](https://github.com/dferber90)! - return cache-control: no-store from flags discovery endpoint

## 4.2.3

### Patch Changes

- [#442](https://github.com/vercel/flags/pull/442) [`622d56e`](https://github.com/vercel/flags/commit/622d56e608f091a8fbfbda0ee076ea3dcf808e52) Thanks [@dferber90](https://github.com/dferber90)! - Remove `@sveltejs/kit` from peer dependencies. It was declared as an optional peer with a `"*"` range, which caused npm to auto-install the newest `@sveltejs/kit` and drag in its transitive `@sveltejs/vite-plugin-svelte` → `vite` peer chain. In non-SvelteKit projects already on Vite 7 (via Vitest, Storybook, etc.) this produced a hard `ERESOLVE` error requiring `npm install --force`. SvelteKit consumers always have `@sveltejs/kit` installed as the framework, so the `flags/sveltekit` entrypoint continues to resolve it from their own tree.

## 4.2.2

### Patch Changes

- [#438](https://github.com/vercel/flags/pull/438) [`d23d9d2`](https://github.com/vercel/flags/commit/d23d9d2b7ab04bb72c8682c0811f20dd6699104f) Thanks [@eps1lon](https://github.com/eps1lon)! - Tracing no longer records Next.js control-flow errors as span errors. Redirects, notFound, and the rejected hanging promises of aborted prerenders (`HANGING_PROMISE_REJECTION`) are re-thrown for the framework to handle, but the flag evaluation span previously reported them via `span.setStatus({ code: 2, message })`, polluting traces with errors like "During prerendering, `connection()` rejects when the prerender is complete" on every aborted runtime prefetch. These spans are now reported as successful (status Ok), since the traced function completed as intended and the error is framework control flow, while genuine evaluation failures keep marking spans as errored.

## 4.2.1

### Patch Changes

- [#434](https://github.com/vercel/flags/pull/434) [`4d6eb10`](https://github.com/vercel/flags/commit/4d6eb10705ab5aa97baac2fc6f50b85a84c4368a) Thanks [@dferber90](https://github.com/dferber90)! - Allow passing a `NextRequest` / Web `Request` directly to `flag(req)` and `evaluate(flags, req)` outside App Router (e.g. in routing middleware).

  Previously only a Pages Router `IncomingMessage`, or a manually-flattened headers object, worked when calling a flag directly — passing a `NextRequest` produced empty headers because it wasn't recognized as already having a `Headers` instance.

## 4.2.0

### Minor Changes

- [#402](https://github.com/vercel/flags/pull/402) [`2cb0b49`](https://github.com/vercel/flags/commit/2cb0b49698019779859181f7825b0956bf7e629a) Thanks [@dferber90](https://github.com/dferber90)! - Allow passing an adapter factory directly to `flag()`

  You can now pass an adapter factory by reference instead of calling it:

  ```ts
  import { vercelAdapter } from "@flags-sdk/vercel";

  // before (still supported)
  flag({ key: "example", adapter: vercelAdapter() });

  // now also works
  flag({ key: "example", adapter: vercelAdapter });
  ```

  `flag()` resolves the factory once per declaration. Passing an already-constructed
  adapter instance continues to work unchanged. Applies to both the Next.js and
  SvelteKit entrypoints.

## 4.1.1

### Patch Changes

- [#399](https://github.com/vercel/flags/pull/399) [`50725a8`](https://github.com/vercel/flags/commit/50725a8dcfaca7b31d89c45c70e3e087366649da) Thanks [@dferber90](https://github.com/dferber90)! - Recognize hanging promise rejection as internal Next.js error

## 4.1.0

### Minor Changes

- [#385](https://github.com/vercel/flags/pull/385) [`201f9d5`](https://github.com/vercel/flags/commit/201f9d5988d7fc307511e35638e66769d38cedb3) Thanks [@dferber90](https://github.com/dferber90)! - When applications call `evaluate()` or `precompute()` function from `flags/next` it now defers bulk evaluation to the underlying adapters in case those support it, or otherwise falls back to evaluating each flag individually.

  This speeds up evaluation for applications that need to evaluate multiple flags at once, as the runtime needs to handle fewer promises and more work is reused. In testing we have seen a 20x improvement when called with 100 flags.

  ```tsx
  import { evaluate } from "flags/next";
  import { flagA, flagB } from "../flags";

  // pass a list of flags
  const [valueA, valueB] = await evaluate([flagA, flagB]);

  // pass an object
  const { a, b } = await evaluate({ a: flagA, b: flagB });
  ```

  Adapters can opt into bulk evaluation by implementing a `bulkDecide` method and setting a stable `adapterId`. When both are present, flag evaluation groups flags that share the same `adapterId` and `identify` source and invokes `bulkDecide` once per group instead of calling `decide` per flag. Flags without a bulk-capable adapter still resolve through the normal per-flag path inside `evaluate()` and still benefit from now reusing the shared per-request headers, cookies, and overrides reads.

  Tracing reflects this grouping. `evaluate()` (and therefore `precompute()`) now emits an `evaluate` span carrying a `flagCount` attribute. Within it, bulk-evaluated flags no longer emit an individual per-flag `run` span; instead each adapter group emits a single `batch` span (carrying the `adapterId`, the `keys` evaluated in the batch, and `cachedCount`/`overrideCount`/`decidedCount` attributes summarizing how the batch resolved) so per-flag instrumentation overhead is not reintroduced. Flags that fall back to the per-flag path continue to emit their own `flag` span as before.

## 4.0.6

### Patch Changes

- c08f3e5: Improve performance by caching `next/headers` imports.

  Previously every flag evaluation in Next.js App Router would run
  `await import("next/headers")`. The imported module is cached by
  the runtime, but we would still go through the event loop unnecessarily.

  Now we cache the resolved module in a local variable so only the
  first call awaits the dynamic import; subsequent calls skip the
  microtask entirely.

- c08f3e5: Reduce microtask queue overhead in flag evaluation by replacing the async IIFE around `decide()` with a direct call and `Promise.resolve()`.

## 4.0.5

### Patch Changes

- dd1396e: Guard internal flag hooks when Vercel does not expose the expected runtime helpers during evaluation.

## 4.0.4

### Patch Changes

- 77727aa: The Flags SDK now handles when an app goes from precomputing one or more flags to precomputing none.

  In this case we use `__no_flags__` as the serialized value so the app will still rewrite and prerender the page.

  `precompute`, `generatePermutations`, `serialize` and `deserialize` were adjusted to generate and parse `__no_flags__` correctly.

## 4.0.3

### Patch Changes

- 795dfd4: Throw on declaration if flag is missing decide function.

  When a feature flag is declared without a decide function, or with an adapter that is missing a decide function we will now throw an error at declaration time.

## 4.0.2

### Patch Changes

- 5f3757a: drop tsconfig dependency

## 4.0.1

### Patch Changes

- d4108c8: - expose `clearDedupeCacheForCurrentRequest` to allow clearing the cache of a deduped function for the current request

## 4.0.0

### Major Changes

- bc7944e: **BREAKING CHANGES** The general purpose `encrypt` and `decrypt` functions were replaced by dedicated functions, and it is now required to return version information from the flags discovery endpoint. See the [Upgrade Guide](https://github.com/vercel/flags/blob/main/packages/flags/guides/upgrade-to-v4.md) for upgrade instructions.

### Minor Changes

- bc7944e: Add `createFlagsDiscoveryEndpoint` helper functions when creating the `/.well-known/vercel/flags` endpoint for Next.js App Router and SvelteKit.

## 3.2.0

### Minor Changes

- 701f3c2: feat: provide precompute patterns for SvelteKit

## 3.1.2

### Patch Changes

- b79a84a: Pass the `defaultValue` to the adapter's decide function

## 3.1.1

### Patch Changes

- 6955b68: emit reduced console info when falling back to defaultValue during development
- cf532da: Update package.json and tsup.config.js for flags package

## 3.1.0

### Minor Changes

- 76feb16: Add `mergeProviderData` function to `@vercel/flags`.

  This function allows merging ProviderData from multiple sources.

  This is handy when you declare feature flags in code, and want to extend those definitions with data loaded from your feature flag provider.

  ```ts
  import { verifyAccess, mergeProviderData, type ApiData } from "@vercel/flags";
  import { getProviderData } from "@vercel/flags/next";
  import { NextResponse, type NextRequest } from "next/server";
  import { getProviderData as getStatsigProviderData } from "@flags-sdk/statsig";
  import * as flagsA from "../../../../flags-a"; // your feature flags file(s)
  import * as flagsB from "../../../../flags-b"; // your feature flags file(s)

  export async function GET(request: NextRequest) {
    const access = await verifyAccess(request.headers.get("Authorization"));
    if (!access) return NextResponse.json(null, { status: 401 });

    const providerData = await mergeProviderData([
      // expose flags declared in code first
      getProviderData({ ...flagsA, ...flagsB }),
      // then enhance them with metadata from your flag provider
      getStatsigProviderData({ consoleApiKey: "", projectId: "" }),
    ]);

    return NextResponse.json<ApiData>(providerData);
  }
  ```

### Patch Changes

- 2713ea7: Handle `undefined` values

  - fix: Fall back to `defaultValue` when a feature flag returns `undefined`
  - fix: Throw error when a flag resolves to `undefined` and no `defaultValue` is present

  The value `undefined` can not be serialized so feature flags should never resolve to `undefined`. Use `null` instead.

  Fix exports

  - fix: Export `Identify` and `Decide` types

## 3.0.2

### Patch Changes

- 708d5e2: generatePermutations: infer options of boolean flags

## 3.0.1

### Patch Changes

- 7e21d4f: add metadata to package.json

## 3.0.0

### Major Changes

- db89f0d: - **BREAKING CHANGE** removed all `unstable_` prefixes, e.g. `unstable_flag` is now `flag`

  - **BREAKING CHANGE** removed `getPrecomputationContext`, use `dedupe` instead (see below)
  - **BREAKING CHANGE** moved all provider functions to dedicated packages
    - `@vercel/flags/providers/launchdarkly` → `@flags-sdk/launchdarkly`
    - `@vercel/flags/providers/statsig` → `@flags-sdk/statsig`
    - `@vercel/flags/providers/split` → `@flags-sdk/split`
    - `@vercel/flags/providers/hypertune` → `@flags-sdk/hypertune`
    - `@vercel/flags/providers/optimizely` → `@flags-sdk/optimizely`
    - `@vercel/flags/providers/happykit` → `@flags-sdk/happykit`
  - **BREAKING CHANGE** changed `.run({})` behavior

  See [flags-sdk.com](https://flags-sdk.com/) for the latest APIs.

- db89f0d: remove unstable\_ prefixes

### Minor Changes

- db89f0d: **@vercel/flags/next: Added a `dedupe` function**

  `dedupe` is a middleware-friendly version of `React.cache`. It allows ensuring a function only ever runs once per request.

  ```ts
  import { dedupe } from "@vercel/flags/next";

  let i = 0;
  const runOnce = dedupe(async () => {
    return i++;
  });

  await runOnce(); // returns 0
  await runOnce(); // still returns 0
  ```

  This function is useful when you want to deduplicate work within each feature flag's `decide` function. For example if multiple flags need to check auth you can dedupe the auth function so it only runs once per request.

  `dedupe` is also useful to optimistically generate a random visitor id to be set in a cookie, while also allowing each feature flag to access the id. You can call a dedupe'd function to generate the random id within your Edge Middleware and also within your feature flag's `decide` functions. The function will return a consistent id.

  ```ts
  import { nanoid } from "nanoid";
  import { cookies, headers } from "next/headers";
  import { dedupe } from "@vercel/flags/next";

  /**
   * Reads the visitor id from a cookie or returns a new visitor id
   */
  export const getOrGenerateVisitorId = dedupe(
    async (): Promise<{ value: string; fresh: boolean }> => {
      const visitorIdCookie = (await cookies()).get("visitor-id")?.value;

      return visitorIdCookie
        ? { value: visitorIdCookie, fresh: false }
        : { value: nanoid(), fresh: true };
    }
  );
  ```

  > Note: "once per request" is an imprecise description. A `dedupe`d function actually runs once per request, per compute instance. If a dedupe'd function is used in Edge Middleware and in a React Server Component it will run twice, as there are two separate compute instances handling this request.

  > Note: This function acts as a sort of polyfill until similar functionality lands in Next.js directly.

## 2.7.0

### Minor Changes

- fb50709: Adds support for using feature flags in Pages Router.

  The same feature flag declared for App Router can now also be used in Pages Router. Feature flags need to be used server-side.

  Note that your implementation of the actual feature flag needs to be compatible with Pages Router if you plan on using it inside of Pages Router. This means you can not call functions like `headers()` and `cookies()` which are not available in Pages Router. You can instead rely on the `headers` and `cookies` arguments passed to your `decide` function as `decide({ headers, cookies })`.

  **Dynamic usage example**

  ```ts
  export async function getServerSideProps({ req }) {
    const showFreeDeliveryBanner = await showFreeDeliveryBannerFlag(req);
    return { props: { showFreeDeliveryBanner } };
  }
  ```

  **Precomputed usage example**

  ```ts
  import { bannerFlags, showFreeDeliveryBannerFlag } from "./flags";
  import type {
    GetStaticPaths,
    GetStaticProps,
    InferGetStaticPropsType,
  } from "next";
  import { unstable_generatePermutations as generatePermutations } from "@vercel/flags/next";

  export const getStaticPaths = (async () => {
    const codes = await generatePermutations(bannerFlags);

    return {
      paths: codes.map((code) => ({ params: { code } })),
      fallback: "blocking",
    };
  }) satisfies GetStaticPaths;

  export const getStaticProps = (async (context) => {
    const showFreeDeliveryBanner = await showFreeDeliveryBannerFlag(
      context.params!.code as string,
      bannerFlags
    );

    return { props: { showFreeDeliveryBanner } };
  }) satisfies GetStaticProps<{ showFreeDeliveryBanner: boolean }>;
  ```

- 87503b6: Return `createdAt` and `updatedAt` as part of the provider data for those that support it

## 2.6.3

### Patch Changes

- 69f8df0: use defaultValue when an async decide function throws
- 65d3d73: add MIT license

## 2.6.2

### Patch Changes

- 80e0737: Add Next.js 15 compatibility.

  Uses the async versions of `headers` and `cookies` to avoid warnings during development.

## 2.6.1

### Patch Changes

- 9c379a8: add pagination to LaunchDarkly provider

## 2.6.0

### Minor Changes

- 7b9aa17: evaluate flags once per request only by reusing the result
- b049c26: add SvelteKit support

### Patch Changes

- c12f4d4: Deprecates `FlagsReporter` and `injectFlags`.

  Web Analytics now automatically detects flags present in the DOM, so these are no longer necessary.

  You can safely remove `FlagsReporter` and any calls to `injectFlags`.

- 1be4799: add no-store to LaunchDarkly provider

## 2.5.1

### Patch Changes

- 3a68cf7: Simplify middleware usage

  BREAKING CHANGE: `unstable_precompute` now returns code directly

  **Before**

  ```ts
  const values = await unstable_precompute(precomputeFlags, context);
  const code = await unstable_serialize(precomputeFlags, values);
  ```

  **After**

  This can now be done in a single function call.

  ```ts
  const code = await unstable_precompute(precomputeFlags, context);
  ```

  **Other notes**

  `unstable_precompute` conceptually calls `unstable_evaluate` and `unstable_serialize` to generate the code.

  This can also be done manually if you need access to `values`:

  ```ts
  const values = await unstable_evaluate(precomputeFlags, context);
  const code = await unstable_serialize(precomputeFlags, values);
  ```

  It's also possible to get the value of a specific flag in middleware based on the precomputation:

  ```ts
  // flags.ts
  export const showBanner = flag({
    /* ... */
  });
  export const precomputeFlags = [showBanner /* ... */];

  // middleware.ts
  const code = await unstable_precompute(precomputeFlags, context);
  const banner = showBanner(code, precomputeFlags);
  ```

## 2.5.0

### Minor Changes

- 1003c29: add experimental `@vercel/flags/next` pattern [for working with feature flags in Next.js](https://vercel.com/docs/workflow-collaboration/feature-flags/flags-pattern-nextjs)

## 2.4.0

### Minor Changes

- c132300: Add `reportValue` function to report resolved flags
- 5911721: add HappyKit provider
- bf47adb: Provide a the `unstable_getFlagsProps` and `unstable_setGlobalFlagsAnalyticsKeys` functions that can be used to integrate with Vercel Analytics

## 2.3.0

### Minor Changes

- be714bd: add hypertune provider

## 2.2.1

### Patch Changes

- 6f401cc: update README

## 2.2.0

### Minor Changes

- a6883ad: Add Optimizely provider
- af787a9: Include Experiments from Statsig in `getStatsigData`

### Patch Changes

- ae3f59c: Fix pagination for Statsig provider in `getStatsigData`

## 2.1.2

### Patch Changes

- b22ab52: support undefined as authHeader in verifyAccess for Pages Router compatibility
- 155d5ac: make overrideEncryptionMode optional in ApiData type

## 2.1.1

### Patch Changes

- 6b79659: expose ApiData type

## 2.1.0

### Minor Changes

- abae5af: Add verifyAccess to allow skipping encryption on the .well-known/vercel/flags endpoint

## 2.0.0

### Major Changes

- 59befe1: Unify `encrypt` and `decrypt` functions

  BREAKING CHANGE
  Replace the existing calls to any encrypt* or decrypt* functions like `encryptApiData`, `encryptOverrides`, `encryptValues` or `decryptApiData`, `decryptOverrides`, `decryptValues` with `encrypt` or `decrypt`

## 1.1.2

### Patch Changes

- 9ff283b: Fix auto-import showing `@vercel/flags/*` as option

## 1.1.1

### Patch Changes

- 80a1acc: Fix type export for providers

## 1.1.0

### Minor Changes

- 1f4fb18: Add Statsig and Split providers and update exports in package.json

## 1.0.0

### Major Changes

- c1e29ea: BREAKING CHANGE: `VERCEL_FLAGS_SECRET` env var has been renamed to `FLAGS_SECRET`
  - Rename your `VERCEL_FLAGS_SECRET` environment variable to `FLAGS_SECRET` in your project settings on vercel.com
  - Pull down the latest environment variables using `vercel env pull .env.local`

## 0.2.1

### Patch Changes

- 794b711: prevent xss

## 0.2.0

### Minor Changes

- 11a4bb6: add LaunchDarkly provider

## 0.1.9

### Patch Changes

- 1808b9c: fix auto-import in vs code defaulting to wrong path

## 0.1.8

### Patch Changes

- 91f801d: add JSDoc to `FlagDefinitionsType`, `FlagValuesType` and `FlagOverridesType`

## 0.1.7

### Patch Changes

- 1dbfd2c: add jsdoc to origin

## 0.1.6

### Patch Changes

- fa6a6d1: rename types to end with \*Types to avoid clash with component names

## 0.1.5

### Patch Changes

- 0e97393: omit src folder from package

## 0.1.4

### Patch Changes

- fe169df: change README wording

## 0.1.3

### Patch Changes

- effd1f6: replace url with origin in FlagDefinition type

## 0.1.2

### Patch Changes

- a4ee199: add main export
- 1a97981: rename data-variant-values to data-variant-state

## 0.1.1

### Patch Changes

- 446f640: rename types
- c1d2bee: fix return value of decryptOverrides

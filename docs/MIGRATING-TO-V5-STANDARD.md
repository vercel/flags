# Migrate a repository to the Flags SDK v5 (`standard` prerelease)

Instructions for a coding agent that runs in a consumer repository: an application which uses the Flags SDK (`flags`, before that `@vercel/flags`) with Next.js or SvelteKit.

The target is the `standard` prerelease of v5 with these features:

1. One runtime for all frameworks, with a build plugin (`@flags-sdk/next`, `@flags-sdk/sveltekit`).
2. Sources: an OpenFeature provider and its `getEvaluationContext`, in source modules `flags/sources/<name>.ts`. Each flag has a source: the SDK has no adapters and no `identify`.
3. The input of a call: `flag({ input })`.
4. Flags files (`*.flags`): flags as data, compiled by the build plugins.
5. Declaration files of flags files (`*.flags.d.ts`), written by `npx flags typegen`, and committed.

Phases 1 and 2 are required, and they belong together: after the install of phase 1, each flag without a source throws when its module loads. Do phase 2 directly after phase 1, and run the checks of phase 1 after phase 2. Phases 3 to 5 are separate steps. Do them in order, and stop after any phase if the user asked for less.

## Rules for the agent

- Keep the behavior of the application. A flag must return the same value for the same request before and after the migration, unless this document names a change in behavior.
- Do one phase at a time. After each phase, run the checks of that phase. Do not start the next phase with failing checks.
- If the repository has a commit convention, make one commit for each phase. Do not push, and do not open a pull request, unless the user asked for it.
- Do not change flag keys. A key is the identity of a flag in the flag management system and in Flags Explorer. The names of exports can stay as they are.
- Do not edit `*.flags.d.ts` by hand. Run `npx flags typegen`.
- Stop and report to the user (do not guess) when:
  - the application uses webpack with Next.js (`next dev --webpack`, `next build --webpack`, or a `webpack` function in `next.config.*` that the build needs), or Next.js older than 16;
  - SvelteKit is older than 2.20;
  - a check fails and the cause is not clear after one attempt to fix it;
  - a flag would change its value, its key, or its default value.
- At the end, give the user the report of [Report](#report).

## Phase 0: Inventory

Find what the repository uses. Do not change files in this phase.

```sh
# The packages and their versions
cat package.json
npm ls flags @vercel/flags next @sveltejs/kit 2>/dev/null

# The imports of the SDK
grep -rn --include='*.ts' --include='*.tsx' --include='*.js' --include='*.mjs' --include='*.svelte' \
  -e "from 'flags" -e 'from "flags' -e "@vercel/flags" -e "@flags-sdk/" . --exclude-dir=node_modules

# The declarations of flags, adapters and identify functions
grep -rn --exclude-dir=node_modules -e "flag(" -e "flag<" -e "adapter:" -e "identify" -e "decide" -e "dedupe(" .

# APIs which v5 removes: run(), the fields of a flag, the types of adapters
grep -rn --exclude-dir=node_modules -e "\.run(" -e "\.identify" -e "\.adapter" -e "\.decide(" \
  -e "type Adapter" -e "Adapter<" -e "Identify<" -e "bulkDecide" .

# The type object of an earlier prerelease, which is json now
grep -rn --exclude-dir=node_modules -e "type: 'object'" -e 'type: "object"' .

# Precompute, Flags Explorer, and the SvelteKit hook
grep -rn --exclude-dir=node_modules -e "precompute" -e "generatePermutations" -e "getPrecomputed" \
  -e "createFlagsDiscoveryEndpoint" -e "getProviderData" -e "createHandle" .

# Existing flags modules and flags files
find . -path ./node_modules -prune -o \( -name '*.flags.ts' -o -name '*.flags.tsx' -o -name '*.flags' \) -print
```

Check that the installed SDK has the features of this document:

```sh
npx flags typegen --help
```

It must print the usage of `flags typegen`. If the command is not found, the installed `flags` is too old: stop and report.

Write down for each flag:

- its key and the name of its export;
- `adapter` (which factory, e.g. `vercelAdapter()`), `identify` (which function), `decide` (inline logic or not);
- `defaultValue`, `options`, `description`, `origin`, `config`;
- where it is called: App Router, Pages Router, routing middleware, `load`, a hook, precompute.

## Phase 1: The runtime and the build plugin (required)

### 1.1 Install

Install `flags` and the package of the framework, in the versions which the user gives. Do not pick other versions.

```sh
# Next.js
npm install flags@standard @flags-sdk/next@standard
# SvelteKit
npm install flags@standard @flags-sdk/sveltekit@standard
```

If the repository still uses `@vercel/flags`, replace it with `flags` in `package.json` and in all imports.

Adapter packages (`@flags-sdk/vercel`, `@flags-sdk/statsig`, …) are for v4: `flag()` of v5 throws for a flag with `adapter`. Phase 2 replaces each adapter with an OpenFeature provider. After phase 2, remove the adapter packages which the application does not use any more. Keep a package if the application uses another export of it, e.g. `getProviderData` of `@flags-sdk/vercel` for Flags Explorer.

### 1.2 Imports

- `flag`, `evaluate`, `dedupe`, `precompute`, `generatePermutations`, `getPrecomputed`, `getProviderData` and the types come from `flags`.
- `flags/next` and `flags/sveltekit` are removed. Replace each import:
  - `from 'flags/next'` → `from 'flags'`;
  - `from 'flags/sveltekit'` → `from 'flags'`, except `createHandle` and `createFlagsDiscoveryEndpoint`, which come from `@flags-sdk/sveltekit`;
  - `createFlagsDiscoveryEndpoint` of Next.js comes from `@flags-sdk/next`.
- `flags/react` (e.g. `FlagValues`) stays.

### 1.3 The build plugin

Next.js (16 or later, with Turbopack). `withFlags` must be the outer plugin:

```ts
// next.config.ts
import { withFlags } from '@flags-sdk/next/plugin';

export default withFlags(nextConfig);
// with other plugins: withFlags(withOtherPlugin(nextConfig))
```

Remove `--webpack` from the scripts if it is only there out of habit. If the build needs webpack, stop and report.

SvelteKit (2.20 or later). Add `flags()` after `sveltekit()`:

```ts
// vite.config.ts
import { sveltekit } from '@sveltejs/kit/vite';
import { flags } from '@flags-sdk/sveltekit/vite';
import { defineConfig } from 'vite';

export default defineConfig({ plugins: [sveltekit(), flags()] });
```

In SvelteKit, `createHandle` is optional now. A flag gets the request from `getRequestEvent()`. Keep an existing `createHandle({ flags })` hook, because it puts the flag values into the page for the Vercel Toolbar and can serve Flags Explorer. Its `secret` option is optional.

### 1.4 Calls

- App Router, `load`, actions, endpoints, hooks: `await flag()` works without arguments.
- Pages Router and routing middleware: keep passing the request, `await flag(request)` and `await precompute(flags, request)`.
- A flag inside `"use cache"` throws. Move the call out of the cached function, and pass the value in.

### 1.5 Changes in behavior (SvelteKit only)

The rules of the former `flags/next` now apply in SvelteKit too:

- a flag returns its `defaultValue` when `decide` throws or returns `undefined`;
- the cache of a request is per flag and per evaluation context.

Look for code which depends on the old behavior, e.g. a `try`/`catch` around a flag call which expects an error. Report it.

### 1.6 Optional: the manifest route of Next.js

For the dev manifest at `/.well-known/flags/manifest.json` (Flags Explorer and tools), add:

```ts
// app/.well-known/flags/manifest.json/route.ts
export { GET } from '@flags-sdk/next/manifest';
```

SvelteKit needs no route. The plugin serves the manifest in `vite dev`.

### Checks of phase 1

Run these checks after phase 2. Before, each flag without a source throws when its module loads.

Run the scripts that the repository has, in this order, and fix the failures:

```sh
npx tsc --noEmit          # or the type-check script of the repository
npm run lint              # if present
npm test                  # if present
npm run build             # next build or vite build
```

Then start the dev server, open a page which evaluates flags, and check that it renders with the same flag values as before.

## Phase 2: Sources with OpenFeature providers

A source is an [OpenFeature](https://openfeature.dev) provider plus the function which creates its evaluation context. It replaces `adapter` and `identify` on each flag. Each flag needs a source, also a flag which only its `decide` decides: the SDK has no adapters, and `flag()` throws for a flag without a source, or with `adapter` or `identify`. The SDK calls `getEvaluationContext` one time for each request and source, and all flags of the source share the result.

### 2.1 Find a provider for each adapter

A source needs an OpenFeature provider of the server. Map each adapter of the inventory:

- `vercelAdapter()` of `@flags-sdk/vercel` → `VercelProvider` of `@vercel/flags-core/openfeature`. It takes the same evaluation context as the entities of `vercelAdapter`, so the result of the former `identify` can stay as it is. Give it the same client as the adapter had, so that the flags still come from the same project:

  | The adapter | The provider |
  | --- | --- |
  | `vercelAdapter()` (the default client: the flags of the project of the deployment, from `FLAGS` or OIDC) | `new VercelProvider()` |
  | `createVercelAdapter(client)` with a client of the application, e.g. of `createClient(…)` with a `clientName` | `new VercelProvider(client)`, with the same client object |
  | `createVercelAdapter({ projectId: 'prj_…' })` (the flags of a connected project) | `new VercelProvider(createClient({ projectId: 'prj_…' }))` |
  | `createVercelAdapter('vf_server_…')` or a connection string | `new VercelProvider('vf_server_…')` |

  - If the application already creates its clients, e.g. in a module which several adapters import, import the same client into the source module. Do not create a second client for the same project: each client has its own connection and its own usage tracking.
  - A client can be created at module scope: it connects on its first evaluation. A function which returns the client lazily is fine as long as the source module calls it one time, e.g. `export const provider = new VercelProvider(getSiteClient())`.
  - Keep the options of the existing client, e.g. `clientName`, `projectId` or `experimental_reportExposures`.

- Install the packages of the provider. `@vercel/flags-core` has `@openfeature/server-sdk` as a peer dependency, and `@openfeature/server-sdk` has `@openfeature/core` as a peer dependency. Install all three explicitly, also with pnpm, which otherwise can leave `@openfeature/core` out or warn about it:

  ```sh
  pnpm add @vercel/flags-core @openfeature/server-sdk @openfeature/core
  ```

  Use the versions which the `peerDependencies` of the installed `@vercel/flags-core` and `@openfeature/server-sdk` name, e.g. `@openfeature/server-sdk@1.18.0` for a `@vercel/flags-core` which pins `1.18.0`. Check with `pnpm ls @openfeature/server-sdk @openfeature/core` that each is installed one time.
- Another adapter: use the OpenFeature server provider of that flag management system. Read its documentation for the shape of the evaluation context (e.g. `targetingKey`), and map the result of the former `identify` to it, so that the targeting stays the same.
- An adapter without an OpenFeature provider, or a case where the mapping of the context is not clear: stop and report, with the flags of that adapter. v5 has no adapters, so these flags can not stay on the adapter. Do not write a provider which wraps the SDK of the system, unless the user asks for it.

### 2.2 Group the flags

Group the flags which get a source by the pair (provider, identify):

- Flags with the same adapter and the same `identify` function belong to one source.
- Flags with the same adapter but different `identify` functions need one source for each `identify`. Another option is one source with an input (phase 3). Choose separate sources unless the user asks otherwise.
- Flags with only `decide` and no adapter get a source too: one source module for them, e.g. `flags/sources/local.ts`, whose provider gives each flag its default value (see [2.3](#23-write-the-source-modules)). They keep `decide`, which replaces the provider. `decide` still receives `headers` and `cookies`.
- If such a flag has `identify`, move its body into `getEvaluationContext` of that source module. `decide` receives the result as `entities`, as before. Flags with only `decide` but different `identify` functions need one source module for each `identify`.
- A flag with an adapter and its own `decide` can use a source and keep `decide`. Then `decide` replaces the provider, and receives the evaluation context as `entities`.

Name each source after its system or its purpose, e.g. `vercel`, `statsig`, `marketing`. The name starts with a letter and has only letters, digits, `-` and `_`.

### 2.3 Write the source modules

One file for each source, in `flags/sources/` at the root of the application, or in `src/flags/sources/` if the application has `src`. Use one of the two places, not both.

```ts
// flags/sources/vercel.ts
import type { GetEvaluationContextParams } from 'flags';
import { VercelProvider } from '@vercel/flags-core/openfeature';

export const provider = new VercelProvider();

export function getEvaluationContext({ request }: GetEvaluationContextParams) {
  // The body of the former identify function. identify received
  // { headers, cookies }, and request has the same headers and cookies.
  return { user: { id: request.cookies.get('user-id')?.value } };
}
```

The source module for flags with only `decide`:

```ts
// flags/sources/local.ts
// The flags of this source have a decide function, which replaces the
// provider. The provider gives each flag its default value.
import type { GetEvaluationContextParams, Provider } from 'flags';

export const provider: Provider = {
  metadata: { name: 'local' },
  resolveBooleanEvaluation: (_key, defaultValue) => ({ value: defaultValue }),
  resolveStringEvaluation: (_key, defaultValue) => ({ value: defaultValue }),
  resolveNumberEvaluation: (_key, defaultValue) => ({ value: defaultValue }),
  resolveObjectEvaluation: (_key, defaultValue) => ({ value: defaultValue }),
};

// Only if the flags had an identify function: its body
export function getEvaluationContext({ request }: GetEvaluationContextParams) {
  return { visitorId: request.cookies.get('visitor-id')?.value };
}
```

Rules:

- A source module exports only `provider`, `getEvaluationContext` (if necessary) and `origin` (optional). Other exports, including `default`, fail the manifest. Put helpers into another file, e.g. `flags/sources/_shared.ts` (a name which starts with `_` is not a source).
- Annotate the parameter of `getEvaluationContext` with `GetEvaluationContextParams`. A source module has no contextual type, so without the annotation TypeScript reports an implicit `any`.
- `request` has `headers`, `cookies` and `url` (if the framework gives it). Replace `identify({ headers, cookies })` with `getEvaluationContext({ request })`, and `headers`/`cookies` with `request.headers`/`request.cookies`.
- The result can keep `undefined` values, e.g. `{ user: { id: cookie?.value } }`: the provider receives the context without them. Do not add code which removes them. A function or an object with methods in the result is a type error.
- A `dedupe` around the former `identify` is not necessary any more, because the SDK caches the evaluation context per request. It can stay.
- Importing a source module must have no side effects other than creating the provider, because the build plugins import it for the manifest.

### 2.4 Use the sources in the flags

```ts
// before
export const showBanner = flag<boolean>({
  key: 'show-banner',
  adapter: vercelAdapter(),
  identify,
  defaultValue: false,
});

export const heroText = flag<string>({
  key: 'hero-text',
  adapter: vercelAdapter(),
  identify,
  defaultValue: 'Welcome',
});

// after
import * as vercel from './flags/sources/vercel';

export const showBanner = flag({
  key: 'show-banner',
  source: vercel,
  defaultValue: false,
});

export const heroText = flag({
  key: 'hero-text',
  source: vercel,
  type: 'string',
  defaultValue: 'Welcome',
});
```

- Give each flag a `source`, and remove `adapter` and `identify` from it. A flag without a source, or with `adapter` or `identify`, is a type error and throws when its module loads.
- A flag with only `decide` gets the `local` source of [2.2](#22-group-the-flags), e.g. `flag({ key: 'beta', source: local, decide: ({ cookies }) => … })`. Without `type`, it is a boolean flag also there: add `type` for other values.
- **A flag with a source and without `type` is a boolean flag.** Add `type: 'string'`, `type: 'number'` or `type: 'json'` to each flag whose values are not booleans. The type is never inferred: a `defaultValue` or an option of another type throws when the module loads. The provider evaluates the flag with the method of the type, e.g. `resolveStringEvaluation`, and `resolveObjectEvaluation` for `json`.
- `json` is for each JSON value: objects, arrays, `null`, and values of more than one type, e.g. `number | null`. There is no type `object`: an earlier prerelease had it, and now `type: 'object'` throws with the hint to use `'json'`. Replace each `type: 'object'` with `type: 'json'`.
- An object or an array as the value of a `json` flag works with the OpenFeature SDKs of each language. `null`, a boolean, a number or a string as the value itself works in JavaScript, Go and Java, but not in Python. If code in another language reads the flag too, report it to the user, and do not change the values of the flag.
- Remove the type arguments of `flag<…>()` where the value type follows from `defaultValue` or `options`. With a source, TypeScript infers the types. Type arguments are a problem in phase 3: `flag<string>({ source })` does not compile when the source has an input.
- Keep `key`, `defaultValue`, `options`, `description`, `origin` and `config` as they are.

### 2.5 Changes in behavior of sources

- `getEvaluationContext` runs one time for each request and source, not one time for each flag.
- When `getEvaluationContext` throws, the flags of the source return their `defaultValue`, and overrides still apply. Before, a throwing `identify` made the flag call reject. Look for code which catches that error, and report it.
- When the provider returns an error code (e.g. `FLAG_NOT_FOUND`), throws, or returns a value of another type, the flag returns its `defaultValue`. Without a `defaultValue`, it throws a `FlagEvaluationError` with the `code` of the error.
- `evaluate([a, b])` evaluates each flag with the provider. There is no batch call (`bulkDecide`).
- `flag.run()`, `flag.identify`, `flag.decide`, `flag.adapter` and the types `Adapter` and `Identify` are removed. Replace a call of `run({ identify: entities })` with an input (phase 3), or with a source whose `getEvaluationContext` gives the entities. Report each use which you can not replace.
- An adapter could give the flags an `origin` (the link in Flags Explorer), `config.reportValue` and `experimental_reportOverride`. A provider gives none of them.
  - `origin`: if Flags Explorer showed links for these flags, export `origin` from the source module, e.g. `export const origin = { provider: 'vercel', projectId: 'prj_…' }` with the id of the project of the flags. Ask the user for the id if it is not in the repository. Do not use `provider.client.origin` of `VercelProvider`: it can contain the SDK key, and the manifest stores the origin.
  - `reportValue` and `experimental_reportOverride`: `VercelProvider` has both, as `vercelAdapter` had. For another provider, report the difference to the user, and do not add workarounds.

### Checks of phase 2

The checks of phase 1, and also:

- `npx tsc --noEmit` has no errors in the source modules (e.g. no implicit `any`).
- No flag declaration has `adapter` or `identify` any more, and each has `source`. No module throws "has no source" or "has an adapter or identify" when it loads.
- The modules with flags load without the error "has the type boolean, so its defaultValue must be of that type". Such an error means a missing `type`.
- With the manifest route (Next.js) or `vite dev`, `/.well-known/flags/manifest.json` lists each source under `sources`, and each flag of a source has `"source": "<name>"` and its `type`.
- The pages render with the same flag values as before. Compare a few flags with a known targeting, e.g. a cookie which turns a flag on.

## Phase 3: The input of a call (only where it is necessary)

Use an input only for data which the request does not have, but the calling code has, e.g. a route parameter, the id of a product, or a setting for one evaluation. Do not add inputs without such a need.

```ts
// flags/sources/pages.ts
import type { GetEvaluationContextParams } from 'flags';
import { VercelProvider } from '@vercel/flags-core/openfeature';

export const provider = new VercelProvider();

export function getEvaluationContext({
  request,
  input,
}: GetEvaluationContextParams<{ slug: string }>) {
  return {
    user: { id: request.cookies.get('user-id')?.value },
    page: { slug: input.slug },
  };
}
```

```ts
const banner = await showBanner({ input: { slug: params.slug } });
const [a, b] = await evaluate([showBanner, pageLayout], { input: { slug } });
// Pages Router and routing middleware: put the request into the options
const banner = await showBanner({ input: { slug }, request });
```

- The type of `input` in `GetEvaluationContextParams<…>` sets the input of all flags of the source. If the input can not be `undefined`, each call must give it. Use `GetEvaluationContextParams<{ slug: string } | undefined>` if some calls have no input.
- `evaluate()` takes one input, which must fit the input of each flag in the list.
- A flag whose input is required can not be precomputed. `precompute` and `generatePermutations` show a type error. Keep such flags out of precompute groups.
- Settings for the provider of one evaluation, e.g. `disableExposureLogging`, go into the input. `getEvaluationContext` puts them into the evaluation context, because an OpenFeature provider receives only the evaluation context.

### Checks of phase 3

The checks of phase 1. `npx tsc --noEmit` shows each call which misses a required input: fix each call, do not change the type to optional to silence it.

## Phase 4: Flags files

A flags file (`*.flags`) declares flags as data. The build plugins compile it into a module with `flag()`, so the application imports its flags as before.

### 4.1 Which flags to convert

Convert a flag if all of these are true:

- it has a source (phase 2);
- it has no `identify`, no `adapter`;
- it has no `origin` and no `config` (a flags file has no fields for them). An `origin` which only contains the key of the flag can move to the source module: `export const origin = (key: string) => \`https://…/${key}\``;
- its other fields are plain data: `key`, `description`, `defaultValue`, `options`.

A flag with `decide` can be converted too: declare it in a flags file whose source has a `TypedInMemoryProvider`, and move the body of `decide` into a resolver of the provider (see 4.2b). Then the flags files list all flags.

Leave the other flags in TypeScript. Both kinds can be used side by side.

### 4.2 Write the flags file

```js
// app.flags (or src/lib/app.flags in SvelteKit)
source vercel

flag showBanner {
  key: "show-banner"
  description: "Shows the banner on the home page"
  defaultValue: false
}

flag heroText {
  key: "hero-text"
  source: "marketing"
  type: "string"
  options: ["Welcome", { value: "Sale", label: "Sale text" }]
  defaultValue: "Welcome"
}
```

Rules:

- `source <name>` is the default source of the file: the source module `flags/sources/<name>.ts`. A flag can name another source in its field `source`. Each flag needs a source.
- `flag <name>`: the name is the name of the export. Keep the export names of the TypeScript declarations, so that the imports only change their path.
- `key`: the key of the flag. Copy it exactly. Without `key`, the key is the name, so always write `key` when the key differs from the export name.
- **A flag without `type` is a boolean flag.** Write `type: "string"`, `type: "number"` or `type: "json"` for every flag whose values are not booleans. The type never comes from `defaultValue` or `options`. `json` is for objects, arrays, `null` and values of more than one type; `type: "object"` is an error.
- The body is JSON5: keys without quotes, single or double quotes, trailing commas, and comments. A new line can replace a comma.
- A flag whose TypeScript type is a union of its options (e.g. `flag<'control' | 'express'>` with `options: ['control', 'express']`) gets `additionalOptions: false`: the declaration file then types it as the union. Only do this if each value of the provider is an option, because a value which is not an option now returns the `defaultValue`. A flag whose options are only suggestions, and which can have other values, stays without `additionalOptions` and has the type `string`. With `additionalOptions: false`, `defaultValue` must be one of the options.
- A `json` flag with a narrower TypeScript type (e.g. `flag<string[]>`, `flag<number | null>` or an object type) gets a `schema`, so that the declaration file has the same type, e.g. `schema: { type: "array", items: { type: "string" } }` or `schema: { type: ["number", "null"] }`. Use only `type`, `enum`, `const`, `items`, `properties`, `required`, `additionalProperties`, `anyOf` and `description`. The SDK checks each value with the schema: check that the values of the provider fit it, because a value which does not fit now returns the `defaultValue`.
- Types of the values which the application exports next to its flags (e.g. `export type CheckoutLayout = 'control' | 'express'`) can become `type CheckoutLayout = FlagValue<typeof checkoutLayout>` with `FlagValue` of `flags`. A flags file exports only flags.
- An option whose value is an object must be `{ value: … }`, e.g. `{ value: { color: "red" } }`. Other values can be options directly, e.g. `options: [null, 10, 20]` for a `json` flag.

### 4.2b Flags with `decide`

Put the flags whose value code decides into their own flags file, with their own source, e.g. `code.flags` with `source code`:

```ts
// flags/sources/code.ts
import { type GetEvaluationContextParams, TypedInMemoryProvider } from 'flags';
import type * as codeFlags from '../../code.flags';

export const provider = new TypedInMemoryProvider<typeof codeFlags>({
  // The body of the former decide, with the evaluation context
  'qa-tester': (context) => context.email?.endsWith('@vercel.com') ?? false,
});

export function getEvaluationContext({ request }: GetEvaluationContextParams) {
  return { email: request.cookies.get('email')?.value };
}
```

- The resolvers are keyed by the key of the flag, not by its export name.
- A resolver gets the evaluation context of the source, not `headers` and `cookies`. Move what `decide` read from the request into `getEvaluationContext`.
- Run `npx flags typegen` after you write the flags file: the types of the resolvers come from its declaration file. A type error in the provider means a missing resolver, a wrong key or a wrong type of value.
- Use one flags file for the flags of a `TypedInMemoryProvider`: TypeScript requires a resolver for each flag of the file.

### 4.3 Replace the declarations and the imports

- Remove the converted declarations from the TypeScript file.
- Change the imports: `import { showBanner } from './flags'` → `import { showBanner } from './app.flags'`. Import a flags file without an extension other than `.flags`.
- A flags file and a flags module with the same name in one directory (e.g. `app.flags` and `app.flags.ts`) fail the build. Choose another name for one of them.
- Scripts which run without the bundler of the framework, e.g. with `tsx` or `node` (a script which writes precomputed codes, a seed script, a test runner without Vite), can not load a flags file by themselves. Find each script which imports a converted flag, also through other modules. Add the loader to its command: `tsx --import flags/register scripts/generate.ts` or `node --import flags/register …` (Node.js 20.6 or newer). It works in CommonJS and in ES module packages. Do not write your own loader.
- Precompute codes depend on the order of the flags in the group. Prefer explicit arrays, e.g. `[showBanner, heroText]`. A group from a module namespace, e.g. `Object.values(flags)` of `import * as flags from './app.flags'`, has the flags in the order of their export names, with a bundler and with `flags/register`. Do not add code which sorts or filters the namespace to work around a different order: report it instead.
- Precompute groups (`export const marketingFlags = [a, b] as const`) must not be in a `*.flags.ts` module, because a flags module exports only flags. Put them into a normal module, e.g. `precomputed-flags.ts`.
- Constants which only hold the key of a flag for client code (e.g. `export const showBannerKey = 'show-banner'` next to the flag, imported by a `'use client'` file) are not necessary any more: client code imports the flag from the flags file and reads `showBanner.key`. In the browser, a flag of a flags file is a stub with only its `key`; a call throws. Read only `key` in client code: the other fields are `undefined` in the browser. Replace the constants, and remove `import 'server-only'` from the source modules of these flags: the server rendering of client components loads them, and the plugin keeps them out of the bundle of the browser.
- Flags Explorer: add the flags of the flags files to `getProviderData` or `createHandle`, e.g.:

  ```ts
  import * as appFlags from './app.flags';
  import * as codeFlags from './flags';

  getProviderData({ ...codeFlags, ...appFlags });
  ```

### Checks of phase 4

- Start the dev server or run the build one time, so that the plugin writes the declaration files, or run `npx flags typegen`.
- `npx tsc --noEmit` passes, and an import of each flag from its flags file has the right value type.
- The build passes. An error in a flags file fails the build with its file, line and column: fix the flags file.
- Each script of `package.json` which loads a flags file runs, e.g. `npm run generate`. A `SyntaxError` at the first line of a `.flags` file means that the script has no `--import flags/register`.
- The manifest lists the flags of the flags files, with `"module": "app.flags"` in their declarations, and with the same keys, types, options and default values as before.
- The pages render with the same flag values as before.

## Phase 5: Declaration files in the repository

Each flags file has a declaration file next to it, e.g. `app.flags.d.ts`. Commit these files. Then the type check works in a new clone, in CI and for other agents, without a dev server or a build.

1. Write them, and remove stale ones:

   ```sh
   npx flags typegen
   ```

2. Make sure that Git does not ignore them. Remove `*.flags.d.ts` from `.gitignore` if it is there.

3. Mark them as generated, so that GitHub collapses them in diffs:

   ```txt
   # .gitattributes
   *.flags.d.ts linguist-generated=true
   ```

4. Exclude them from formatters and linters. Otherwise a formatter changes them, also in a hook before a commit (e.g. lint-staged), and the check of step 5 fails:
   - Prettier: add `*.flags.d.ts` to `.prettierignore`;
   - Biome: add `"!**/*.flags.d.ts"` to `files.includes` in `biome.json`;
   - ESLint: add `**/*.flags.d.ts` to the ignores.

5. Check them in CI. Add a script, and run it where CI runs the type check:

   ```json
   { "scripts": { "flags:check": "flags typegen --check" } }
   ```

   `flags typegen --check` writes nothing and fails if a declaration file is not up to date. If the CI configuration is not clear, add the script only, and report it.

6. Optional: GitHub highlights flags files as JSON5:

   ```txt
   # .gitattributes
   *.flags linguist-language=JSON5
   ```

7. Tell the team (e.g. in the README or in `AGENTS.md` of the repository):
   - After a change of a `.flags` file, run `npx flags typegen` and commit the declaration files with it. The dev servers also write them.
   - When a merge or a rebase stops with a conflict in a `*.flags.d.ts` file, resolve the `.flags` files first, then run `npx flags typegen --resolve`. It writes each conflicting declaration file again from its flags file and stages it. A declaration file whose flags file still has a conflict stays.

### Checks of phase 5

```sh
npx flags typegen --check   # passes
git status                  # the *.flags.d.ts files are tracked, not ignored
npx tsc --noEmit            # passes in a clean clone without a build
```

To check the last line, clone the branch into a temporary directory, install, and run `npx tsc --noEmit` there without `next dev`, `vite dev` or a build.

## Report

At the end, report to the user:

- the phases which are done, and the commits;
- each flag which changed its file or its source, with its key, and the flags with only `decide` which got a `local` source;
- the adapter packages which you removed, and the ones which stay, with the export which the application still uses;
- each change in behavior which applies to this repository (phase 1.5, phase 2.5), and the code it can affect;
- the flags which stay in TypeScript, and why (e.g. `decide`, `origin`, `config`);
- each check which you could not run, and why;
- the open questions, e.g. a CI configuration which you did not change.

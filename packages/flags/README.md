![hero illustration](./assets/hero-dark.png)

# Flags SDK

The feature flags toolkit for every framework.

From the creators of Next.js, the Flags SDK is a free open-source library that gives you the tools you need to use feature flags in your application.

- One API for all frameworks: declare a flag once, and use it in Next.js, SvelteKit or plain server code
- Works with any flag provider, custom setups or no flag provider at all
- Compatible with the App Router, the Pages Router and routing middleware
- Built for feature flags and experimentation

See [flags-sdk.dev](https://flags-sdk.dev/) for full docs and examples.

> This is version 5, a prerelease (`npm install flags@standard`). See [Upgrading from v4](#upgrading-from-v4).

To emit OpenTelemetry `feature_flag.evaluation` log records, install `@opentelemetry/api-logs` and pass a `LoggerProvider` to `setLoggerProvider` from `flags`. Records include the flag key, a uniquely matched labeled variant when available, or a generic error type for failed evaluations. Flag values and evaluation context are not logged.

## Installation

Install `flags` and the package of your framework:

```sh
# Next.js
npm install flags @flags-sdk/next

# SvelteKit
npm install flags @flags-sdk/sveltekit
```

## Setup

The package of your framework gives the SDK the current request. Add its build plugin.

Next.js (16 or later, with Turbopack):

```ts
// next.config.ts
import { withFlags } from '@flags-sdk/next/plugin';

export default withFlags({});
```

SvelteKit (2.20 or later):

```ts
// vite.config.ts
import { sveltekit } from '@sveltejs/kit/vite';
import { flags } from '@flags-sdk/sveltekit/vite';
import { defineConfig } from 'vite';

export default defineConfig({ plugins: [sveltekit(), flags()] });
```

The plugin points the alias `flags/framework` to the binding of the framework. Then a flag reads the headers and the cookies of the current request: in Next.js from `headers()` and `cookies()`, in SvelteKit from `getRequestEvent()`.

## Usage

Each flag has a source: an [OpenFeature](https://openfeature.dev) provider, which evaluates the flag, and the function which creates the evaluation context for it (see [Sources](#sources)). A source is a file in `flags/sources`:

```ts
// flags/sources/shop.ts
import type { GetEvaluationContextParams } from 'flags';
import { VercelProvider } from '@vercel/flags-core/openfeature';

export const provider = new VercelProvider();

export function getEvaluationContext({ request }: GetEvaluationContextParams) {
  return { targetingKey: request.cookies.get('user-id')?.value ?? 'anonymous' };
}
```

Declare your flags in a file of their own, e.g. `flags.ts`:

```ts
// flags.ts
import { flag } from 'flags';
import * as shop from './flags/sources/shop';

export const showBanner = flag({
  key: 'show-banner',
  source: shop,
  defaultValue: false,
});
```

Call the flag on the server. In a React Server Component of Next.js:

```tsx
// app/page.tsx
import { showBanner } from '../flags';

export default async function Page() {
  const banner = await showBanner();
  return <div>{banner ? 'Banner is on' : 'Banner is off'}</div>;
}
```

In a `load` function of SvelteKit:

```ts
// src/routes/+page.server.ts
import { showBanner } from '$lib/flags';

export async function load() {
  return { banner: await showBanner() };
}
```

When the provider fails, the flag returns its `defaultValue`. Signals of the framework, e.g. `redirect()` or `notFound()`, are thrown again.

A flag which the code of the application decides has a `decide` function. It replaces the provider of the source, and gets the evaluation context of the source as `entities`, and the headers and the cookies of the request. When `decide` throws or returns `undefined`, the flag returns its `defaultValue`:

```ts
export const betaBanner = flag({
  key: 'beta-banner',
  source: shop,
  defaultValue: false,
  decide: ({ cookies }) => cookies.get('beta')?.value === '1',
});
```

To evaluate more than one flag, use `evaluate`:

```ts
import { evaluate } from 'flags';

const [banner, checkout] = await evaluate([showBanner, newCheckout]);
```

### Read evaluation details

Call `.details()` on a server flag to get its value and OpenFeature details.
This works for TypeScript flags and flags imported from `.flags` files.

```ts
const result = await banner.details();
if (result.flagMetadata['vercel.assignmentReason'] === 'experiment') {
  return result.value;
}
return null;
```

The result includes `flagKey`, `value`, `flagMetadata` and, when available,
`reason`, `variant`, `errorCode` and `errorMessage`. Both call forms pass `providerOptions`
to the provider unchanged. The Vercel provider includes the assignment reason
in `flagMetadata` whenever the result includes an experiment. A custom `decide` supplies only a value.
Errors return the default with reason `ERROR`, or throw if the flag has no default.

Use the same request and input as a normal call. A Toolbar override returns
reason `OVERRIDE`. Pass `ignoreOverrides: true` to skip SDK overrides for one call.

```ts
await banner({ ignoreOverrides: true });
await banner.details({ ignoreOverrides: true });
await evaluate([banner, layout], { ignoreOverrides: true });
```

This leaves the displayed value alone. It
does not disable the provider's own targeting rules or exposure logging.

Call `.details()` first if you need both the value and the details. A normal
read can reuse that value. A value-only read discards metadata, so
a later detailed read can evaluate the provider again. Reads that skip
overrides have a separate request cache. Precomputed codes contain values only.

### Passing the request

Where the framework gives no current request, pass it yourself. This works without a build plugin:

```ts
// The Pages Router of Next.js, or routing middleware
const banner = await showBanner(request);

// The reroute hook of SvelteKit
const code = await precompute(marketingFlags, request);
```

The request can be a Web `Request`, a `NextRequest`, or an `IncomingMessage` of the Pages Router.

### Precompute

Precompute evaluates a group of flags once, e.g. in routing middleware, and puts their values into a short, signed code in the URL. The page reads the values from the code, so it can stay static:

```ts
import { flag, generatePermutations, precompute } from 'flags';

export const marketingFlags = [showBanner, newCheckout] as const;

// routing middleware
const code = await precompute(marketingFlags, request);

// the page, e.g. app/[code]/page.tsx
const banner = await showBanner(code, marketingFlags);

// build all pages at build time
const codes = await generatePermutations(marketingFlags);
```

### Flags modules

A module whose name ends in `.flags` with a module extension, e.g. `shop.flags.ts`, is a flags module: each of its exports is a flag. The extension can be `.ts`, `.tsx`, `.js`, `.jsx`, `.mts`, `.cts`, `.mjs` or `.cjs`.

```ts
// shop.flags.ts
import { flag } from 'flags';
import * as shop from './flags/sources/shop';

export const showBanner = flag({
  key: 'show-banner',
  source: shop,
  description: 'Shows the banner on the home page',
  defaultValue: false,
  options: [false, true],
});
```

The build plugins find the flags modules of the project, and make the manifest of the flags from their exports, e.g. for Flags Explorer:

- In development, the manifest is at `/.well-known/flags/manifest.json`.
- After a build, the manifest is the file `flags-manifest.json`: in `distDir` for Next.js (`.next/flags-manifest.json`), and in the server output for SvelteKit (`.svelte-kit/output/server/flags-manifest.json`). In production, there is no public endpoint.

Rules:

- A flags module exports only flags. Put other values, e.g. a list of flags for `precompute`, into a different module. Otherwise the manifest fails with an error.
- Importing a flags module must have no side effects, e.g. no network connections, because the plugins import it to read the exports.
- Import a flags module without its extension, e.g. `import { showBanner } from './shop.flags'`.
- A flags module has one file. Two files of the same flags module in one directory, e.g. `shop.flags.ts` and `shop.flags.js`, or `shop.flags.ts` and a flags file `shop.flags`, fail the build: the import `./shop.flags` would not be clear. In development, the manifest route shows the error.
- Two exports with the same key must declare the same flag.
- The plugins find the flags modules by their name, and read no file for it. They skip `node_modules`, the output of builds (`dist`, `build`, `out`, `coverage`), hidden directories, and symbolic links.

The manifest reads only the exports, and evaluates no flag:

```json
{
  "version": 1,
  "sources": { "shop": { "module": "flags/sources/shop.ts" } },
  "definitions": {
    "show-banner": {
      "type": "boolean",
      "options": [{ "value": false }, { "value": true }],
      "defaultValue": false,
      "description": "Shows the banner on the home page",
      "declaredInCode": true,
      "source": "shop",
      "declarations": [{ "module": "shop.flags.ts", "export": "showBanner" }]
    }
  }
}
```

The `type` is the `type` of the flag: `boolean` without it.

The plugins also import the source modules (`flags/sources/<name>.ts`). `sources` lists them by name, and each flag has the name of its source.

### The manifest in code

`getManifest()` of `flags/manifest` gives the manifest to server code, e.g. to a page which shows the flags for debugging. It is the same in each framework:

```tsx
// app/debug/flags/page.tsx (Next.js), or a load function of SvelteKit
import { getManifest } from 'flags/manifest';

const manifest = await getManifest();
```

- It imports the flags modules, the flags files and the source modules, and evaluates no flag. It works in development and in a build.
- It needs the build plugin of the framework: the plugin points the module `flags/modules` to the list of the modules of the application. Without a plugin, `getManifest()` throws.
- The manifest describes all flags of the application. Do not show it to each visitor in production: protect the page, e.g. with `verifyAccess`, or render it only in development.

## `FLAGS_SECRET` (optional)

On Vercel, the SDK works without a `FLAGS_SECRET`. Flags Explorer overrides and the flags discovery endpoint use tokens that Vercel signs, `encryptFlagValues` encrypts flag values with the public key of Vercel, and precompute signs its codes with a key that Vercel provides for each deployment. For local development, run `vercel env pull` so the SDK can identify your project. On Vercel, your project must expose the [system environment variables](https://vercel.com/docs/environment-variables/system-environment-variables).

You still need a `FLAGS_SECRET` to [precompute](https://flags-sdk.dev/principles/precompute) flags in production outside of Vercel or in a prebuilt deployment (`vercel build` and `vercel deploy --prebuilt`), when your project does not expose the system environment variables, to use Flags Explorer outside of Vercel or locally without `vercel env pull`, or to create your own encrypted overrides, for example in end-to-end tests. Projects that already have a `FLAGS_SECRET` keep working without changes.

The `FLAGS_SECRET` value must have a specific length (32 random bytes encoded in base64) to work as an encryption key. Create one using node:

```sh
node -e "console.log(crypto.randomBytes(32).toString('base64url'))"
```

Use a separate `FLAGS_SECRET` value for each environment (Development, Preview, Production), and mark the Preview and Production values as Sensitive. Run the generator once per environment to produce distinct values, then store each on Vercel:

```sh
vercel env add FLAGS_SECRET production --sensitive --value <production-secret>
vercel env add FLAGS_SECRET preview --sensitive --value <preview-secret>
vercel env add FLAGS_SECRET development --value <development-secret>
```

When set, the SDK uses this secret to read overrides, to encrypt flag values in case they are sent to the client and should stay secret, and to sign precomputed codes. The SDK also reads it from the environment of the framework, e.g. `$env` of SvelteKit during `vite dev`.

## Sources

A source combines an [OpenFeature](https://openfeature.dev) provider with the function which creates the evaluation context for that provider. The Flags SDK has no adapters: the provider of the source evaluates its flags, and each flag has a source. Each source is a file in `flags/sources`, in the directory of the application or in `src`. The name of the file is the name of the source:

```ts
// flags/sources/shop.ts
import type { GetEvaluationContextParams } from 'flags';
import { VercelProvider } from '@vercel/flags-core/openfeature';

export const provider = new VercelProvider();

export function getEvaluationContext({ request }: GetEvaluationContextParams) {
  return { targetingKey: request.cookies.get('user-id')?.value ?? 'anonymous' };
}
```

A flag imports the source module, and gets it as its `source`:

```ts
// shop.flags.ts
import { flag } from 'flags';
import * as shop from './flags/sources/shop';

export const showBanner = flag({
  key: 'show-banner',
  source: shop,
  defaultValue: false,
});

export const heroText = flag({
  key: 'hero-text',
  source: shop,
  type: 'string',
  defaultValue: 'Welcome',
});
```

- A source module exports `provider`, and `getEvaluationContext` if the provider needs an evaluation context, and `origin` (see below). It exports nothing else. The manifest fails with an error for other exports.
- The provider is an OpenFeature provider of the server, e.g. `new VercelProvider()` of `@vercel/flags-core/openfeature`, or the provider of another flag management system. The SDK does not depend on `@openfeature/server-sdk`: its types fit the providers of OpenFeature.
- `new VercelProvider()` uses the default client, which reads the flags of the project of the deployment. To read another project, or to keep the options of a client of the application, pass the client: `new VercelProvider(client)`, e.g. with `createClient({ projectId: 'prj_…' })` of `@vercel/flags-core`. Use one client for each project, also for several sources.
- `VercelProvider` needs `@openfeature/server-sdk`, and that needs `@openfeature/core`. Install both, e.g. `pnpm add @vercel/flags-core @openfeature/server-sdk @openfeature/core`.
- The source name starts with a letter and has only letters, digits, `-` and `_`, e.g. `flags/sources/shop.ts`. Other files in the directory, e.g. `shop.test.ts` or `_shared.ts`, are not sources. Two files with the same source name, e.g. `flags/sources/shop.ts` and `src/flags/sources/shop.ts`, fail the build.
- Two source modules with the same exports, e.g. the same shared provider object without `getEvaluationContext` and `origin`, are one source: the manifest can not tell which flags belong to which name, and fails with an error. Keep one of them, or give each its own exports, e.g. its own provider object.
- The SDK calls `getEvaluationContext({ request })` one time for each request and source. All flags of the source share the result, and the provider receives it as the evaluation context, e.g. `{ targetingKey: 'user-1' }`. Without `getEvaluationContext`, the evaluation context is `{}`.
- The result keeps its own type, also with `undefined` values, e.g. `{ targetingKey: cookie?.value }`. The provider receives it without the `undefined` values, which an OpenFeature context can not have: a property whose value is `undefined` is left out, and an `undefined` in an array becomes `null`. `OpenFeatureContext<C>` is the type which the provider receives. A function or an object with methods (e.g. a `Map`) in the result is a type error.
- `request` has the same shape in each framework: `headers`, `cookies`, and `url` (if the framework gives it).

The type of a flag:

- A flag with a source and without `type` is a boolean flag. Set `type` for other values. The type is never inferred from `defaultValue` or `options`: a `defaultValue` or an option of another type throws when the flag is declared.
- The types have the names of JSON (as in JSON Schema), so that they are the same in each language:

  | `type`      | Values                                                                  | TypeScript |
  | ----------- | ----------------------------------------------------------------------- | ---------- |
  | `"boolean"` | `true`, `false`                                                         | `boolean`  |
  | `"string"`  | strings                                                                 | `string`   |
  | `"number"`  | numbers                                                                 | `number`   |
  | `"json"`    | each JSON value: objects, arrays, `null`, booleans, numbers and strings | `Json`     |

- Use `json` for objects, for arrays, and for a value which can have more than one type, e.g. `number | null`: `flag<number | null>({ key: 'limit', source, type: 'json' })`.
- `json` is the type "structure" of OpenFeature. The spec of OpenFeature does not say which values a structure can be, and its SDKs do not agree. An object or an array works in each language. `null`, a boolean, a number or a string as the value itself works in JavaScript, Go and Java, but not in Python, where a provider can return only a dict or a list. For a flag which other languages read too, use an object or an array, e.g. `{ "limit": null }`.
- The provider evaluates the flag with the method of its type: `resolveBooleanEvaluation`, `resolveStringEvaluation`, `resolveNumberEvaluation`, or `resolveObjectEvaluation` for `json`. A provider without the method fails the flag.

Errors:

- When the provider returns an error code, e.g. `FLAG_NOT_FOUND`, or throws, or returns a value of another type, the flag returns its `defaultValue`. Without a `defaultValue`, the flag throws a `FlagEvaluationError` with the `code` of the error.
- Without a `defaultValue`, the provider gets a placeholder as its default value: `false`, `''`, `0` or `{}`. The SDK never returns it.
- When `getEvaluationContext` throws, the flags of the source return their `defaultValue`. Overrides still apply.

The provider:

- A provider can have two settings of the Flags SDK: `config: { reportValue: false }`, when the provider reports each value to the Vercel request context itself, and `experimental_reportOverride`, which observes the values of the override cookie. `VercelProvider` of `@vercel/flags-core/openfeature` has both.
- The SDK calls `initialize` of the provider one time, before the first evaluation, with the evaluation context. The evaluations which wait for it share one call. After a failure, the next evaluation tries again, except after an error with the code `PROVIDER_FATAL`.
- `evaluate()` evaluates each flag with the provider. The flags of a source share one evaluation context.
- A flag has no `adapter` and no `identify`, because the source gives the provider and the evaluation context. A flag with `adapter` or `identify` throws when it is declared. A `decide` function of the flag replaces the provider, and receives the evaluation context as `entities`.
- Importing a source module must have no side effects other than creating the provider, because the build plugins import it for the manifest.
- The manifest lists the sources by name, and gives each flag the name of its source and its type.

The origin:

- `export const origin = 'https://…'` (or `{ provider: 'vercel', projectId: 'prj_…' }`) tells where the flags of the source are managed. Flags Explorer links each flag to it, and the manifest has it in the entry of the source. A flag with its own `origin` keeps it.
- `origin` can also be a function of the key of a flag, e.g. ``(key) => `https://dashboard.example/flags/${key}` ``. Then each flag has its own origin in the manifest.
- The origin is public information. Do not put credentials into it, e.g. an SDK key, because the manifest of the build stores it.

Where a file is not practical, e.g. in a library or a test, `defineSource({ provider, getEvaluationContext, origin })` creates a source in code. It works in the same way, but has no name in the manifest. A flags module exports only flags, so it can not export a source.

### What goes into the evaluation context

The evaluation context is the input of the decision. The SDK uses it as the key of the cache of a request, and it shows up where flags are debugged, e.g. in the logs of a provider. So:

- Put only the values which the decision needs into it, as plain data: e.g. a user ID, a team ID, a plan, a country, a locale, or a boolean for a request from a test server.
- Do not put credentials into it, e.g. an `authorization` header, a session token or a signed cookie. Read them in `getEvaluationContext`, e.g. to call an API or to verify a JWT, and return only the results, e.g. the ID of the user and whether the user is an employee.
- A side effect after the decision, e.g. the report of an exposure, belongs to the provider, e.g. to a resolver of a `TypedInMemoryProvider`, not to `getEvaluationContext`. It runs in the request, so the functions of the framework for the request still work there, e.g. `cookies()` of `next/headers`.
- The SDK calls `getEvaluationContext` one time for each request and source, also when the page evaluates only one flag of the source. When some flags need an expensive value, e.g. the result of an API call, and others do not, give them separate sources: e.g. a source for the flags of teams, which calls the API of teams, and a source for the flags of users, which does not.

### Input

A call can give an input to the source, e.g. data which only the page has, like a route parameter. `getEvaluationContext` receives it next to the request, and its type sets the input of the flags of the source:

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
    targetingKey: request.cookies.get('user-id')?.value ?? 'anonymous',
    slug: input.slug,
  };
}
```

```ts
// app/[slug]/page.tsx
const banner = await showBanner({ input: { slug } });

// more than one flag: the input must fit the input of each flag
const [banner, layout] = await evaluate([showBanner, pageLayout], {
  input: { slug },
});

// where the framework gives no current request, add it to the options
const banner = await showBanner({ input: { slug }, request });
```

- If the input can not be `undefined`, each call must give it. TypeScript shows an error for `showBanner()` or `showBanner(request)`. If the input can be `undefined`, the input is optional.
- `evaluate()` gives one input to all its flags, so the input must fit the input of each flag: it is the intersection of their inputs. `{ locale: string } | undefined` means "no input, or an input with a `locale`". Next to a flag with a required `{ slug: string }`, the flag gets an input, so `evaluate()` needs both `slug` and `locale`. For keys which a source does not always need, make them optional: with `{ locale?: string } | undefined`, `{ input: { slug } }` is enough.
- The SDK calls `getEvaluationContext` one time for each request, source and input. Two inputs with the same plain data are the same input, also in different objects. Other inputs, e.g. class instances, are compared by identity.
- A flag whose input is required can not be precomputed, because the input is not known in advance. `precompute` and `generatePermutations` show a type error for it.
- The input can also carry settings for the provider of one evaluation, e.g. `disableExposureLogging`. `getEvaluationContext` puts them into the evaluation context, because an OpenFeature provider receives only the evaluation context.
- With a source, let TypeScript infer the types of `flag()`: `flag({ key, source, defaultValue })`. If you give only the value type, e.g. `flag<string>({ key, source })`, the input type falls back to `undefined`, and a source with an input does not fit.

## Flags files

A flags file (`*.flags`) declares flags as data, without code. The build plugins compile it into a module with `flag()`, so an application imports its flags as from a flags module:

```js
// marketing.flags
source shop

flag showBanner {
  key: "show-banner"
  description: "Shows the banner on the home page"
  defaultValue: false
}

flag heroText {
  source: "cms"
  type: "string"
  options: ["Welcome", { value: "Sale", label: "Sale text" }]
  defaultValue: "Welcome"
}
```

```ts
import { heroText, showBanner } from './marketing.flags';

const banner = await showBanner({ input: { slug } });
```

The format:

- `source <name>` names the source of the flags of the file: the source module `flags/sources/<name>.ts`. A flag can have another source in its field `source`. Each flag needs a source.
- `flag <name>` declares a flag. The name is the name of the export, a JavaScript identifier, but not a reserved word, `eval` or `arguments`. Any other name works, also `flag`. The key in the flag management system is the field `key`, or else the name.
- The body is optional, and is JSON5: keys without quotes, strings in single or double quotes, trailing commas, and comments (`//` and `/* … */`). A new line can replace the comma between two entries.
- The fields are `key`, `source`, `description`, `type` (`"boolean"`, `"string"`, `"number"` or `"json"`), `defaultValue`, `options`, `additionalOptions` and `schema`.
- A flag without `type` is a boolean flag. The type never comes from `defaultValue` or `options`: `flag heroText { defaultValue: "Welcome" }` is an error, with the hint to set `type: "string"`. So the type of a flag changes only with its field `type`.
- `additionalOptions: false` makes the options the only values of the flag, as `additionalProperties: false` in JSON Schema. Its type is the union of the values of its options, e.g. `"alpha" | "beta"` instead of `string`. The SDK checks each value: a value of the provider or of `decide` which is not an option is a type mismatch, and the flag returns its `defaultValue`. An override which is not an option is ignored, with a warning. `options` must not be empty, and `defaultValue` must be one of them. Without it (or with `additionalOptions: true`), a flag can have values which are not options, and its type is the type of its field `type`.
- `schema` gives a `json` flag the shape of its values, with a subset of JSON Schema: `type` (`"null"`, `"boolean"`, `"number"`, `"integer"`, `"string"`, `"array"`, `"object"`, or an array of them), `enum`, `const`, `items`, `properties`, `required`, `additionalProperties`, `anyOf` and `description`. Another keyword is an error, so a schema never looks stricter than the check. The declaration file types the flag from the schema, e.g. `readonly string[]` for `{ type: "array", items: { type: "string" } }`. The SDK checks each value as for `additionalOptions: false`: a value which does not fit returns the `defaultValue`, and such an override is ignored. `defaultValue` and `options` must fit the schema.

  ```js
  flag allowedTeamIds {
    key: "allowed-team-ids"
    type: "json"
    schema: { type: "array", items: { type: "string" } }
    defaultValue: ["vercelians"]
  }

  flag cdnTier {
    key: "cdn-tier"
    type: "json"
    schema: { enum: ["base", "standard", "advanced", null] }
    defaultValue: null
  }
  ```

- An option with an object as its value must be `{ value: … }`, e.g. `{ value: { color: "red" } }`, because an object value and an option look the same. Other values can be options without `{ value: … }`, e.g. `options: [null, 10, 20]` for `type: "json"`.
- Only plain values: nothing is evaluated. An error, e.g. an unknown field or a value of the wrong type, fails the build with its line and column. A source without a source module is an error too.

The manifest has the flags of the flags files, with the file as the module of each declaration, e.g. `{ "module": "marketing.flags", "export": "showBanner" }`. A flags file and a flags module of the same name in one directory, e.g. `marketing.flags` and `marketing.flags.ts`, fail the build, because the import `./marketing.flags` would not be clear.

### Flags which code decides

A flag whose value the code of the application decides, e.g. "only for Vercel employees", also belongs in a flags file. Its source has a `TypedInMemoryProvider`, whose resolvers decide the flags of the file. So the flags file stays the one list of all flags, and the logic stays in TypeScript:

```js
// code.flags
source code

flag qaTester {
  key: "qa-tester"
  defaultValue: false
}

flag checkoutLayout {
  key: "checkout-layout"
  type: "string"
  options: ["control", "express"]
  defaultValue: "control"
  additionalOptions: false
}
```

```ts
// flags/sources/code.ts
import { type GetEvaluationContextParams, TypedInMemoryProvider } from 'flags';
import type * as codeFlags from '../../code.flags';

export const provider = new TypedInMemoryProvider<typeof codeFlags>({
  'qa-tester': (context) => context.email?.endsWith('@vercel.com') ?? false,
  'checkout-layout': 'express',
});

export function getEvaluationContext({ request }: GetEvaluationContextParams) {
  return { email: request.cookies.get('email')?.value };
}
```

- A resolver is the value of the flag, or a function of the evaluation context of the source which returns the value, also asynchronously.
- With the type of the flags file, TypeScript requires a resolver for each flag of the file, by its key, checks the type of each value, e.g. `"control" | "express"` for a flag with `additionalOptions: false`, and types the evaluation context of each function. Use one flags file for the flags of a `TypedInMemoryProvider`.
- When `getEvaluationContext` can return `undefined`, the provider gets `{}`, so each property of the context of a resolver is optional.
- The source module and the declaration file of the flags file import the types of each other. This works: only the types are imported.
- A flag without a resolver is `FLAG_NOT_FOUND`, and an error of a resolver is `GENERAL`: the flag returns its `defaultValue`. The SDK checks each value as for any provider, also `additionalOptions: false` and `schema`.
- The second argument has the settings of the Flags SDK, as for any provider, e.g. `new TypedInMemoryProvider<typeof codeFlags>({ … }, { config: { reportValue: false } })` when the resolvers report the values themselves. The settings apply to all flags of the provider: for flags with other settings, use another source.
- `decide` in `flag()` still works, but prefer a `TypedInMemoryProvider` with a flags file.

### Flags files in client code

Client code can import a flags file, e.g. a client component which needs the key of a flag:

```tsx
'use client';
import { showBanner } from './marketing.flags';

export function Banner() {
  return <div data-flag={showBanner.key} />;
}
```

In the browser, each flag of a flags file is a stub with only its `key`. The key is the only data of a flag which goes into the bundle of the browser: all other data of the flag, and the name of the file, is private and stays on the server, also as comments. The module of the browser imports nothing: not the source modules, and not the SDK. So the code of the providers never goes into the bundle of the browser. A call of a stub throws, because flags evaluate on the server: evaluate the flag in a Server Component, and pass its value to the client.

- In client code, read only `key`. The types are the same as on the server, so TypeScript also shows the other fields, but in the browser they are `undefined`. During the server rendering of a client component they have their values, so a component which renders them gets a hydration error.
- `withFlags` of `@flags-sdk/next` compiles the stubs for the `browser` condition of Turbopack, and `@flags-sdk/sveltekit` for the code which is not for SSR.
- The server rendering of client components still loads the source modules. So a source module of a flags file which client code imports must not import `server-only`: the build fails. It does not need to, because the plugin never puts the source modules into the bundle of the browser.
- Flags modules (`*.flags.ts`) do not get stubs.

### Flags files without a bundler

The build plugins compile flags files only in the code which the bundler of the framework builds. A script which runs with `node` or `tsx`, e.g. a script which writes the precomputed codes before a build, needs the loader `flags/register` (Node.js 20.6 or newer):

```sh
node --import flags/register scripts/generate.ts
tsx --import flags/register scripts/generate.ts
```

- It works for `import` and for `require()`, in ES module and in CommonJS packages. `import` gets an ES module. `require()` gets a CommonJS module with the same exports in the same order (by name, as in the namespace of an ES module) and with `__esModule`, so that `import * as flags` gives the same object as with a bundler, e.g. for `Object.values(flags)` in precompute.
- It also works when the source modules are CommonJS, e.g. when `tsx` compiles them to CommonJS in a package without `"type": "module"`.
- It writes the declaration file of a flags file when it loads it, if the file changed.
- Add `--import flags/register` to each script of `package.json` which loads a flags file, also through other modules.

### Types of flags files

Each flags file has a declaration file next to it, e.g. `marketing.flags.d.ts`. TypeScript finds it for `import … from './marketing.flags'` without any setting. Each flag gets the type of its value and the input of its source, so a call without a required input is a type error.

`FlagValue` of `flags` gives the type of the value of a flag, so code needs no own type for it:

```ts
import type { FlagValue } from 'flags';
import type { checkoutLayout } from './checkout.flags';

// "control" | "express", for a flag with additionalOptions: false
type CheckoutLayout = FlagValue<typeof checkoutLayout>;
```

The declaration file gives the key of each flag as a literal type, e.g. `"checkout-layout"`. So code can type a constant with the key of a flag, e.g. `const key: (typeof checkoutLayout)['key'] = 'checkout-layout'`, and `TypedInMemoryProvider` can check its resolvers. But each flag also has its own type: a parameter with the type `typeof checkoutLayout` accepts only that flag. For a parameter which accepts other flags too, use `Flag<"control" | "express">`, `Flag<boolean>` or `AnyFlag` of `flags`.

Commit the declaration files. Then the type check works in a new clone, in CI and for agents, without a dev server or a build. A change of a flags file shows the change of its types in the same diff.

- `npx flags typegen` writes the declaration files of all flags files, and removes those whose flags file is gone. It needs no build and no network. The header of each declaration file names the command, so whoever reads the file, e.g. an agent after a type error, knows how to update it.
- `next dev`, `next build`, `vite dev` and `vite build` also write the declaration files: when they start, and when a flags file changes.
- In CI, run `npx flags typegen --check`. It writes nothing, and fails if a declaration file is not up to date.
- Mark the declaration files as generated, so that GitHub collapses them in diffs:

  ```txt
  # .gitattributes
  *.flags.d.ts linguist-generated=true
  ```

- Exclude the declaration files from your formatter, e.g. `*.flags.d.ts` in `.prettierignore`, or `"!**/*.flags.d.ts"` in `files.includes` of `biome.json`. Otherwise the formatter changes them, also in a hook before a commit, and `--check` fails.

- When a merge or a rebase stops with a conflict in a declaration file, run `npx flags typegen --resolve`. For each declaration file with a conflict whose flags file has no conflict, it writes the file again from the flags file and stages it with `git add`. A declaration file whose flags file has a conflict stays: resolve the flags file, then run the command again.

When the content mappers of TypeScript are stable, TypeScript reads the flags files itself, and the declaration files are not necessary any more.

## Upgrading from v4

- Import `flag`, `evaluate`, `dedupe`, `precompute`, `generatePermutations` and `getPrecomputed` from `flags`. `flags/next` and `flags/sveltekit` are removed.
- Add the build plugin of your framework (see [Setup](#setup)). Next.js needs version 16 and Turbopack.
- `createFlagsDiscoveryEndpoint` comes from `@flags-sdk/next` or `@flags-sdk/sveltekit`, and `createHandle` from `@flags-sdk/sveltekit`. In SvelteKit, `createHandle` is optional: a flag gets the request from `getRequestEvent()`.
- The rules of `flags/next` apply in all frameworks. In SvelteKit, this changes: a flag returns its `defaultValue` when `decide` throws or returns `undefined`, and the cache of a request is per flag and evaluation context.
- The Flags SDK has no adapters. Each flag has a source (see [Sources](#sources)), whose OpenFeature provider evaluates it: replace `adapter: vercelAdapter()` with a source module which exports `provider = new VercelProvider()` of `@vercel/flags-core/openfeature`, and give the flags `source`. For other flag management systems, use their OpenFeature provider of the server. A flag with `adapter` throws when it is declared.
- `identify` is removed: `getEvaluationContext` of the source creates the evaluation context, one time for each request and source. The provider receives it, and a `decide` function receives it as `entities`. Data which only the page has comes in as the `input` of the call (see [Input](#input)).
- A flag without a source throws when it is declared. For a flag which only the code decides, give it a source and a `decide` function, e.g. a source module whose provider gives each flag its default value.
- `flag.run()`, `flag.identify`, `flag.decide` and `flag.adapter` are removed, and `evaluate()` has no `bulkDecide`: it evaluates each flag with the provider of its source. The types `Adapter` and `Identify` are removed.

## For framework authors

A framework package gives the SDK the current request with a binding: a module which exports `binding`, of the type `FrameworkBinding` of `flags`. Its build plugin points the alias `flags/framework` to that module, e.g. as `@flags-sdk/next` and `@flags-sdk/sveltekit` do. The module must not import `flags` at runtime, because `flags` imports it.

```ts
import type { FrameworkBinding } from 'flags';

export const binding: FrameworkBinding = {
  name: 'my-framework',
  async getHeaders() {
    // The headers of the current request: the same object during a request
  },
  async getRequest() {
    // { headers, cookies? } of the current request
  },
  isFrameworkSignal(error) {
    // Whether the framework must receive the error, e.g. a redirect
    return false;
  },
};
```

A framework with a middleware which wraps the handler gives the request to the runtime of the SDK instead, with `runtime.onInvoke` of `flags/runtime`. The flags which the handler evaluates, also in work which ends later, get this request, and the binding is not called:

```ts
import { runtime } from 'flags/runtime';

// A middleware, e.g. the handle hook of SvelteKit
app.use((c, next) => runtime.onInvoke(c.req.raw, next));
```

A flag gets its request in this order: the request which the call passes, e.g. `flag(request)`, then the request of `runtime.onInvoke`, then the binding. The SDK identifies a request by its `headers` object, so the framework must give the same `headers` object during one request. Each request has one state: the cache of the flag values, the evaluation contexts of the sources, the overrides, and the cache of `dedupe`.

For `getManifest()` of `flags/manifest`, the build plugin also points the alias `flags/modules` to a module which exports `provided = true` and `modules`: one `{ id, load }` for each flags module, flags file and source module, where `id` is the path relative to the project and `load` imports the module (type `FlagsModuleImport` of `flags/manifest`). `@flags-sdk/next` does it with a loader, and `@flags-sdk/sveltekit` with a virtual module.

The manifest of the flags is a public contract too. `flags/tooling` has `isFlagsModuleName`, `findFlagsModules` (which throws a `FlagsModuleConflictError` for a flags module with two files), `createFlagsModulesIndex` (the flags modules, updated from the changed paths of a watcher), `watchFlagsModules` (for a dev server without a watcher of its own) and `writeManifestFromBuild`, and `flags/manifest` has `createManifest` and `validateFlagsManifest`. A build plugin finds the flags modules, imports them with the bundler of the framework, and gives their exports to `createManifest`.

## Documentation

There is a lot more to the Flags SDK than shown in the examples above.

See the full documentation and examples on [flags-sdk.dev](https://flags-sdk.dev/).

## Jest

Add this entry to the `transform` section of your Jest configuration. Keep the existing transforms for JavaScript and TypeScript.

```js
transform: {
  '\\.flags$': 'flags/tooling/jest-transform',
},
```

Set the Jest project root (`rootDir`) to the directory that contains `flags/`. The transformer generates CommonJS modules.

## Vite and Vitest

Add the plugin to `vite.config.ts` or `vitest.config.ts` to import `.flags` files as ES modules.

```ts
import { flags } from 'flags/tooling/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [flags()],
});
```

The plugin looks for sources, contexts and resolvers under the Vite project root. Set Vite's `root` to the application directory if you run tests from a monorepo root.

Vite server transforms support flag evaluation. Browser transforms expose only the flag key. Evaluate flags on the server and pass the values to the client.

### Use the TypeScript 7.1 content mapper

For projects that run their own type check, add this top-level entry to
`tsconfig.json`:

```json
{
  "contentMappers": [{ "package": "flags", "extensions": [".flags"] }]
}
```

Run `tsc --noEmit --runExternalCode`. The mapper reads unsaved file content
from TypeScript and resolves sources relative to the config directory.
Set `"options": { "dir": "../app" }` on the entry to change that directory.

Only disable declaration generation if all your type checkers support
content mappers and allow external code. This includes framework build checks
and your editor. Use `withFlags(config, { declarations: false })` in Next.js
or `flags({ declarations: false })` in SvelteKit. Remove old generated
`.flags.d.ts` files and omit the separate `flags typegen` step.
The mapper supplies types only. Keep the runtime plugin.

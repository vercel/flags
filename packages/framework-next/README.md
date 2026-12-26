# `@flags-sdk/next`

The Next.js integration of the [Flags SDK](https://flags-sdk.dev) v5. It gives `flags` the current request of Next.js.

## Setup

```sh
npm install flags @flags-sdk/next
```

Wrap your configuration with `withFlags`:

```ts
// next.config.ts
import { withFlags } from '@flags-sdk/next/plugin';

export default withFlags({});
```

`withFlags` points the alias `flags/framework` to `@flags-sdk/next/binding`. Then a flag gets the request of the App Router from `headers()` and `cookies()`, and gives it to `getEvaluationContext` of its source:

```ts
// flags/sources/shop.ts
import type { GetEvaluationContextParams } from 'flags';
import { VercelProvider } from '@vercel/flags-core/openfeature';

export const provider = new VercelProvider();

export function getEvaluationContext({ request }: GetEvaluationContextParams) {
  return { targetingKey: request.cookies.get('user-id')?.value ?? 'anonymous' };
}
```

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

```tsx
// app/page.tsx
import { showBanner } from '../flags';

export default async function Page() {
  return (await showBanner()) ? <p>Banner</p> : null;
}
```

- Only Turbopack is supported. A build with webpack throws.
- `withFlags` can also take a configuration function of the phase. Use it as the outer plugin, e.g. `withFlags(withOtherPlugin({}))`.
- In the Pages Router and in routing middleware, pass the request, e.g. `showBanner(request)` or `precompute(flags, request)`.
- In the App Router, the SDK waits for `connection()` before it evaluates a flag. This suspends runtime prefetches and prevents evaluation in `"use cache"`, `"use cache: private"` and `unstable_cache()`. Evaluate the flag outside the cached function and pass the value in.
- Turbopack selects the App Router binding with the `react-server` export condition. The Pages Router does not call `connection()`.
- On Next.js 16.3 and later, the SDK also calls `io()` before it checks the expiry of an override token.

## The manifest of the flags

Declare your flags in flags modules, e.g. `shop.flags.ts` (see the README of `flags`). Then add this route:

```ts
// app/.well-known/flags/manifest.json/route.ts
export { GET } from '@flags-sdk/next/manifest';
```

- In `next dev`, the route returns the manifest of the flags of all flags modules of the project. A new flags module shows up without a restart.
- `next dev` and `next build` find the flags modules one time, and write their list into `node_modules/.cache/@flags-sdk/next/flags-modules.json`. In `next dev`, a watch keeps the list up to date. It reads no file, only the names of the changed paths, and never watches `node_modules`, the output of builds, or hidden directories. It does not follow symbolic links.
- `withFlags` returns a function of the phase. Use it as the outer plugin, e.g. `withFlags(withOtherPlugin({}))`.
- `next build` writes the manifest into `.next/flags-manifest.json` (in `distDir`). In production, the route returns 404.
- A flags module with two files in one directory, e.g. `shop.flags.ts` and `shop.flags`, fails `next build`. In `next dev`, it is logged, and the route shows the error.
- A plugin of Next.js can not add a route, so the route file is necessary. Without it, there is no manifest.
- `withFlags` compiles the flags files (`*.flags`) with a Turbopack loader, and writes their declaration files (`shop.flags.d.ts`) when `next dev` or `next build` starts and when a loader compiles a file. Commit the declaration files, and check them in CI with `npx flags typegen --check` (see the README of `flags`). An error in a flags file fails `next build`.
- The route also imports the source modules (`flags/sources/<name>.ts` in the project or in `src`), so the manifest lists the sources by name. Two source modules with the same name fail `next build`.
- `withFlags(config, { dir })` looks for flags modules only in `dir`, e.g. `dir: 'src'`. The paths in the manifest are then relative to `dir`.

### The manifest in code

`getManifest()` of `flags/manifest` gives the same manifest to server code, e.g. to a page which shows the flags for debugging (see the README of `flags`). `withFlags` points the alias `flags/modules` to `@flags-sdk/next/modules`, which the loader fills with the modules of the application. `getManifest` and `loadManifest` of `@flags-sdk/next/manifest` are deprecated names of it.

## Flags Explorer

`createFlagsDiscoveryEndpoint` creates the endpoint `/.well-known/vercel/flags`:

```ts
// app/.well-known/vercel/flags/route.ts
import { createFlagsDiscoveryEndpoint } from '@flags-sdk/next';
import { getProviderData } from 'flags';
import * as flags from '../../../../flags';

export const GET = createFlagsDiscoveryEndpoint(() => getProviderData(flags));
```

## Precomputed pages

A flag can change which page a visitor sees without making the page render
on each request. Next.js builds the variants ahead of time. `withPrecomputed`
selects one in Proxy and keeps the public URL.

[Build a static pricing page with two currencies](../precompute/README.md#quickstart-two-currencies-one-static-route).
Precompute has its own Next.js plugin. If you use `withFlags`, [wrap it with
`withPrecomputedRoutes`](../precompute/docs/nextjs.md#combine-precompute-with-the-flags-sdk).

- [Use an existing flag](../precompute/docs/items.md)
- [Add precompute to your Proxy and share values across nested pages](../precompute/docs/nextjs.md)
- [Skip impossible combinations](../precompute/docs/constraints.md)

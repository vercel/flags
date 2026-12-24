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
- A flag inside `"use cache"` fails with a clear error: evaluate it outside of the cached function, and pass the value in.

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

Install `@flags-sdk/precompute` alongside `flags` and `@flags-sdk/next`. Use `withFlags` in the Next config as shown above. The new API is independent of the signed precompute API in `flags` and needs no signing key.

Declare [item groups](https://github.com/vercel/flags/tree/standard/packages/precompute) as a named export in a local module, for example `variants.ts`. Use literal group and item keys. A dynamic segment such as `[=pricing]` selects the group named `pricing`. The plugin removes those segments to derive each public path.

```text
app/variants/[=root]/layout.tsx                   root group
app/variants/[=root]/page.tsx                     /variants
app/variants/[=root]/pricing/[=pricing]/page.tsx  /variants/pricing
```

Keep your own Proxy file. Add an unconditional matcher for each public page and one for direct code requests at any depth. You can keep unrelated matchers.

```ts
// proxy.ts
import { withPrecomputed } from '@flags-sdk/next';
import { precomputed } from './variants';

export const config = {
  matcher: ['/variants', '/variants/pricing', '/:path*/flg~:code/:rest*'],
};

export default withPrecomputed(precomputed);
```

For custom logic, pass a second argument: `async (request, event, next) => { return next(); }`. You can return a response early or set headers on the result of `await next()`. Call `next()` instead of `NextResponse.next()` to select the variant. The wrapper rejects incoming code segments before it calls your handler.

In the parent layout, export `precomputed.root.generateStaticParams` as `generateStaticParams`. In the child, generate only the child's parameters. Next runs the child generator for each parent variant.

If the registry specifies [constraints](https://github.com/vercel/flags/tree/standard/packages/precompute#constraints), the child generator uses the parent values to exclude impossible combinations. If an entire parent variant has no valid child, remove the parent generator from the shared layout. Instead, export `precomputed.staticParams(['root', 'pricing'])` as the leaf page's generator.

```tsx
// app/variants/[=root]/pricing/[=pricing]/page.tsx
import { notFound } from 'next/navigation';
import { precomputed } from '@/variants';

export const generateStaticParams = precomputed.pricing.generateStaticParams;

export default async function Page({
  params,
}: PageProps<'/variants/[=root]/pricing/[=pricing]'>) {
  const { theme, monthly, yearly } = precomputed.read(await params, notFound);
  return <p data-theme={theme}>{[monthly, yearly].join(', ')}</p>;
}
```

The plugin checks the route tree, matcher literals, wrapper and group definitions at the start of development and production builds. Restart the dev server after changing them. It supports literal public paths, route groups and nested `[=name]` segments under `app` or `src/app`. Keep ordinary dynamic routes outside these trees. Use a direct wrapper export and a relative named registry import. The plugin reads declarations without executing application code.

Reserve path segments starting with `flg~` for the SDK. Avoid competing rewrites into variant paths. The plugin rejects local rewrite destinations that can supply a code or an ambiguous parameter there. Proxy must run before cache lookup. The wrapper sets `private, no-store` on the public response; the generated variants remain static behind Proxy. Static export and disabled Proxy URL normalization are unsupported. Use these codes only for public UI variants. Check authorization separately at the data source.

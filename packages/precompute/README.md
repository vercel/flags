<img width="115" height="86" style="margin-bottom: -10px" alt="Toasty, the pixel-art toaster" src=".github/assets/logo.png" />

# @flags-sdk/precompute

**Dynamic at the speed of static.**

Run A/B tests from your CDN and keep your pages static. With Precompute,
you render once per variant and choose what to serve on each request.
For a two-variant experiment, **two page renders can serve a million visits.**

| Where you choose the variant | What happens on each visit |
| --- | --- |
| In the browser | The page stays static, but visitors wait for JavaScript to resolve the flag or see the default variant flash first. |
| On the server (SSR) | The first HTML response contains the right variant, but you pay for a fresh render on every request. |
| **In Proxy with Precompute** | Proxy resolves the flag before the cache lookup. The CDN serves the matching prerendered HTML. |

When Proxy makes the decision at the edge, a nearby CDN location can serve
the cached page without a trip to your origin. The first paint shows the
right variant. No waiting for the browser to load JavaScript and then fetch
a flag. No layout shift from swapping variants.

## Features

- **Zero secrets.** No signing keys or environment variables required for precompute.
- **Static by default.** Resolve flags in Proxy and serve the matching prerendered page.
- **Fewer permutations.** Declare constraints between values so Next.js skips impossible combinations.
- **Bring your own Proxy.** Keep your existing `proxy.ts`. The build catches missing matchers.
- **Beyond feature flags.** Precompute any request-dependent value with a finite set of options.
- **Framework-independent.** A standalone core package, with Next.js as the first integration.

## Example: show local prices on a static page

Everyone visits `/pricing`. A customer in the US sees **$100 a month**.
A customer in Germany sees **€90 a month**. Both get the correct price
in the initial HTML.

You know both prices at build time. You only learn the visitor's market
when the request arrives. Next.js builds both pages ahead of time, and
Proxy selects the right one without a redirect.

**Declare all options up front. Prerender only the ones you need.** You can
also build just the US page and let [Incremental Static Regeneration (ISR)](docs/nextjs.md#limit-build-work)
generate the German page on its first request. Next.js caches it for later visits.

## Quickstart: two currencies, one static route

Start with a Next.js 16 App Router project using Turbopack. You only need
Precompute. No Flags SDK or provider is required.

**Install the preview.** Download `precompute.tgz`
from the [package preview](https://github.com/vercel/flags/pull/804#issuecomment-8031781850)
into your project root, then run:

```sh
pnpm add ./precompute.tgz
```

### 1. Define your markets

List the markets in `options`. Proxy calls `resolve` when a request arrives.
This demo reads an `x-market` header so you can test both markets locally.
It defaults to the US price. In your app, use your existing market selection logic.

```ts
// variants.ts
import { definePrecomputed, item } from '@flags-sdk/precompute';

export const precomputed = definePrecomputed({
  pricing: {
    market: item({
      options: ['US', 'DE'],
      resolve: ({ request }) =>
        request.headers.get('x-market') === 'DE' ? 'DE' : 'US',
    }),
  },
});
```

### 2. Route requests to the right page

Wrap your Next.js config. The plugin finds the pages and checks the matchers.

```ts
// next.config.ts
import { withPrecomputedRoutes } from '@flags-sdk/precompute/next/plugin';

export default withPrecomputedRoutes({});
```

The first matcher selects `/pricing`. The second lets Proxy reject direct
requests for internal variants. Other pages skip Proxy. If you already use
Proxy, [keep your handler and matchers](docs/nextjs.md#keep-your-proxy-logic).

```ts
// proxy.ts
import { withPrecomputed } from '@flags-sdk/precompute/next';
import { precomputed } from './variants';

export const config = {
  matcher: ['/pricing', '/:path*/flg~:code/:rest*'],
};

export default withPrecomputed(precomputed);
```

### 3. Build one static page per market

Create the page below, or move your existing `app/pricing/page.tsx` here.
The folder `[=pricing]` selects the `pricing` group. Next.js calls
`generateStaticParams` to get both variants. The page reads the market
from the route parameters, so it can render before any visitor arrives.

```tsx
// app/pricing/[=pricing]/page.tsx
import { notFound } from 'next/navigation';
import { precomputed } from '../../../variants';

export const generateStaticParams = precomputed.pricing.generateStaticParams;

export default async function Page({ params }: PageProps<'/pricing/[=pricing]'>) {
  const { market } = precomputed.pricing.read(await params, notFound);
  return <h1>{market === 'DE' ? '€90 a month' : '$100 a month'}</h1>;
}
```

### 4. See what Next.js built

```sh
pnpm exec next build
pnpm exec next start --hostname localhost
```

Look for two static HTML paths in the build output:

```text
/pricing/[=pricing]
├ ● /pricing/flg~1~0
└ ● /pricing/flg~1~1
```

Those paths are internal. Request the **same public URL** twice:

```sh
curl -s -H 'x-market: US' http://localhost:3000/pricing
curl -s -H 'x-market: DE' http://localhost:3000/pricing
```

The first response contains `<h1>$100 a month</h1>`. The second contains
`<h1>€90 a month</h1>`. You can see the correct price without running JavaScript.

## Go further

- [Add a US-only discount without building a discounted euro page](docs/constraints.md#offer-a-discount-in-one-market)
- [Use an existing flag or evaluate it with different contexts](docs/items.md)
- [Keep your own Proxy logic and share values across nested pages](docs/nextjs.md)
- [Use the core API without Next.js](docs/core.md)
- [How it works, including caching and the limits of public variants](architecture/README.md)

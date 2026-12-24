<img width="115" height="86" style="margin-bottom: -10px" alt="Toasty, the pixel-art toaster" src=".github/assets/logo.png" />

# @flags-sdk/precompute

**Render once per variant. Choose one for each request.**

Everyone visits `/pricing`. Customers in the US see **$100 a month**.
Customers in Germany see **€90 a month**. You want the right currency in
the first HTML response, without rendering the page for every visitor or
switching prices in the browser.

**The visitor's market depends on the request. The prices are already known.**
Precompute separates those two parts:

- **At build time**, Next.js creates a static page for each selected market.
- **At request time**, Proxy selects the matching page. The URL stays
  `/pricing`, and the page itself never reads a request header.

**Declare all options up front. Prerender only the ones you need.** For
example, build the US page and let [Incremental Static Regeneration (ISR)](docs/nextjs.md#limit-build-work)
generate the German page on its first request. Next.js caches that page
for later requests.

## Features

- **Zero secrets.** No signing keys or environment variables required for precompute.
- **Static by default.** Resolve flags in Proxy and serve the matching prerendered page.
- **Fewer permutations.** Declare constraints between values so Next.js skips impossible combinations.
- **Bring your own Proxy.** Keep your existing `proxy.ts`. The build catches missing matchers.
- **Beyond feature flags.** Precompute any request-dependent value with a finite set of options.
- **Framework-independent.** A standalone core package, with Next.js as the first integration.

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

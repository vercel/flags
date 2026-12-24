# @flags-sdk/precompute

**Render once per variant. Choose one for each request.**

A million people can visit `/pricing`, but your page only shows two prices:
**$12 a month** or **$120 a year**. Read the visitor's preference in the
page and Next.js needs the request to render it. Read it in the browser
and the visitor may see the wrong price first.

Precompute lets you keep the page static. **The build needs to know every
possible price, but it doesn't need to know who will see each one.**

- **At build time**, Next.js renders both versions from the options you declare.
- **At request time**, Proxy reads the preference and selects the matching HTML.
  The visitor sees the right price in the first response, at the same URL.

This works for preferences, experiments and [feature flags](docs/items.md)
with a small set of public outcomes. You can change who sees a variant
without rebuilding the page. No signing key is required.

## Quickstart: two prices, one route

Start with a Next.js 16 App Router project using Turbopack. This example uses
a query parameter so you can try both prices without setting up a flag provider.

**Install the preview.** Download `flags.tgz`, `next.tgz` and `precompute.tgz`
from the same [package preview](https://github.com/vercel/flags/pull/804#issuecomment-8031781850)
into your project root, then run:

```sh
pnpm add ./flags.tgz ./next.tgz ./precompute.tgz
```

### 1. Declare the possible outcomes

`options` tells the build what to render. `resolve` runs only when a request
arrives. You can switch between the two prices without a rebuild.

```ts
// variants.ts
import { definePrecomputed, item } from '@flags-sdk/precompute';

export const precomputed = definePrecomputed({
  pricing: {
    billing: item({
      options: ['monthly', 'yearly'],
      resolve: ({ request }) =>
        new URL(request.url).searchParams.get('billing') === 'yearly'
          ? 'yearly'
          : 'monthly',
    }),
  },
});
```

### 2. Route requests to the right page

Wrap your Next.js config. The plugin finds the pages and checks the matchers.

```ts
// next.config.ts
import { withFlags } from '@flags-sdk/next/plugin';

export default withFlags({});
```

The first matcher selects `/pricing`. The second lets Proxy reject direct
requests for internal variants. Other pages skip Proxy. If you already use
Proxy, [keep your handler and matchers](docs/nextjs.md#keep-your-proxy-logic).

```ts
// proxy.ts
import { withPrecomputed } from '@flags-sdk/next';
import { precomputed } from './variants';

export const config = {
  matcher: ['/pricing', '/:path*/flg~:code/:rest*'],
};

export default withPrecomputed(precomputed);
```

### 3. Render both prices

Create the page below, or move your existing `app/pricing/page.tsx` here.
The folder `[=pricing]` selects the `pricing` group. The page reads its
precomputed value from the route parameters.

```tsx
// app/pricing/[=pricing]/page.tsx
import { notFound } from 'next/navigation';
import { precomputed } from '../../../variants';

export const generateStaticParams = precomputed.pricing.generateStaticParams;

export default async function Page({ params }: PageProps<'/pricing/[=pricing]'>) {
  const { billing } = precomputed.pricing.read(await params, notFound);
  return <h1>{billing === 'yearly' ? '$120 a year' : '$12 a month'}</h1>;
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

Those paths are internal. Try the public URL with and without the preference:

| Open | Price in the initial HTML |
| --- | --- |
| [/pricing](http://localhost:3000/pricing) | $12 a month |
| [/pricing?billing=yearly](http://localhost:3000/pricing?billing=yearly) | $120 a year |

## Go further

- [Use an existing flag or evaluate it with different contexts](docs/items.md)
- [Keep your own Proxy logic and share values across nested pages](docs/nextjs.md)
- [Build only possible combinations: 16 pricing variants down to 8](docs/constraints.md)
- [Use the core API without Next.js](docs/core.md)
- [How it works, including caching and the limits of public variants](architecture/README.md)

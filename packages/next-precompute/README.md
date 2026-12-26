# @flags-sdk/next-precompute

**Dynamic at the speed of static.**

Run A/B tests on static Next.js pages. At build time, Next.js prerenders a page for each variant. When someone visits, your code chooses a variant and the CDN can serve the ready page from a nearby cache.

Visitors see the right version on the first paint. The browser doesn't have to fetch an experiment result and swap content after the page loads. Your server doesn't have to render the page for every visit.

## Features

- **Static by default.** Prerender every variant, or build only the popular ones and let Next.js cache the rest on first request.
- **One public URL.** Serve different versions of `/pricing` without a redirect or a visible variant ID.
- **Typed variants.** Declare valid combinations once. TypeScript infers what your resolver can return and what your page can read.
- **Your Proxy stays yours.** Keep your existing logic. The build checks that your matchers cover the routes you configured.
- **Zero secrets.** No signing keys, environment variables, or Flags SDK installation required for precompute.

## Example

Your US pricing page has an experiment. Some visitors get an annual discount. Your German pricing page always shows the standard price.

| Market | Discount | Page |
| --- | --- | --- |
| US | Off | Standard US pricing |
| US | On | US pricing with an annual offer |
| DE | Off | Standard German pricing |

Three pages cover every visitor. There's no fourth page for a German discount because your app never offers one.

## Quickstart

Use Next.js 16 with the App Router and Turbopack. Start with an app that has a root layout. If you have a pricing page, move it into `app/pricing/[=pricing]/`.

Before the first release, run `pnpm build` and `pnpm pack` in `packages/next-precompute`. Install the resulting tarball in your app with `pnpm add /path/to/package.tgz`. After release, use:

```sh
pnpm add @flags-sdk/next-precompute
```

**1. Enable discovery.** The plugin finds each `[=name]` folder and reads its `precompute.ts`.

```ts
// next.config.ts
import { withPrecompute } from '@flags-sdk/next-precompute/plugin';

export default withPrecompute({});
```

**2. Declare the variants and choose one per request.** This example uses two headers so you can try it locally. In production, use your market data and experiment assignment.

```ts
// app/pricing/[=pricing]/precompute.ts
import type { VariantOf } from '@flags-sdk/next-precompute';

export function variants() {
  return [
    { market: 'US', discount: false },
    { market: 'US', discount: true },
    { market: 'DE', discount: false },
  ] as const;
}

export default function precompute(request: Request): VariantOf<typeof variants> {
  if (request.headers.get('x-market') === 'DE') {
    return { market: 'DE', discount: false };
  }

  return { market: 'US', discount: request.headers.get('x-offer') === 'on' };
}
```

**3. Connect Proxy.** The first matcher selects a variant for `/pricing`. The second lets Proxy reject direct requests for internal variant URLs.

```ts
// proxy.ts
import { withPrecomputed } from '@flags-sdk/next-precompute';

export const config = { matcher: ['/pricing', '/pricing/:pricing'] };
export default withPrecomputed();
```

**4. Render the page.** Next.js supplies `PageProps` and the params for each build. The page can read its variant without reading cookies or headers.

```tsx
// app/pricing/[=pricing]/page.tsx
import { precomputed, staticParams } from '@flags-sdk/next-precompute';

export const generateStaticParams = staticParams('pricing');

export default async function Page({ params }: PageProps<'/pricing/[=pricing]'>) {
  const { market, discount } = await precomputed(params);
  return (
    <main>
      <h1>{market === 'DE' ? '29 €' : '$29'} / month</h1>
      {discount && <p>Save 20% with annual billing.</p>}
    </main>
  );
}
```

Run `pnpm next build`. Look for three static paths under `/pricing/[=pricing]`. Start the app with `pnpm next start` and try the same URL twice:

```sh
curl -s http://localhost:3000/pricing
curl -s -H 'x-offer: on' http://localhost:3000/pricing
```

Only the second page shows the annual offer. Run `next dev` or `next build` to generate the types. Add `precompute-env.d.ts` to `.gitignore`.

## When to use it

Use precompute when many visitors share a small set of **public** pages. Every possible result must appear in `variants()`. Undeclared results throw. The default limit is 4,096 combinations per route, including parent segments. Each extra variant divides cache traffic, even if you skip it at build time.

Keep account data and access checks out of variants. Codes are short, unsigned indexes. Use literal paths and `[=name]` segments for these pages. Ordinary dynamic routes elsewhere in the app still work.

## Guides

- [Choose what to prerender and use ISR](./docs/static-generation.md)
- [Share variants across layouts and nested pages](./docs/nesting.md)
- [Keep your existing Proxy and configure matchers](./docs/proxy.md)
- [Generate variants and use the Flags SDK](./docs/variants.md)
- [How discovery, types, and caching work](./docs/architecture.md)

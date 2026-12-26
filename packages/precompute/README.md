# @flags-sdk/precompute

**Dynamic at the speed of static.**

Serve multiple versions of a static Next.js page at one URL. At build time, Next.js prerenders each variant. On each request, your code chooses which page to serve.

Show prices in the visitor’s currency, honor a saved theme, or run an A/B test. Only the choice depends on the request.

The CDN can serve the selected page from a nearby cache without asking your server to render it again. Visitors see the right content on the first paint, without waiting for the browser to fetch a decision and swap content.

## Features

- **Static by default.** Prerender every variant, or build only the popular ones and let Next.js cache the rest on first request.
- **One public URL.** Serve different versions of `/pricing` without a redirect or a visible variant ID.
- **Typed variants.** Declare valid combinations once. TypeScript infers what your resolver can return and what your page can read.
- **Fewer combinations.** [Restrict child variants](./docs/parent-variants.md) by parent values. For example, only signed-out visitors can see a trial offer.
- **Your Proxy stays yours.** Keep your existing logic. The build checks that your matchers cover the routes you configured.
- **Zero secrets.** No signing keys, environment variables, or Flags SDK installation required for precompute.

## Example

Everyone visits `/pricing`. US visitors see prices in dollars and may see an annual offer. German visitors always see the standard price in euros.

| Market | Discount | Page |
| --- | --- | --- |
| US | Off | Standard US pricing |
| US | On | US pricing with an annual offer |
| DE | Off | Standard German pricing |

Next.js builds three pages. You can leave out the fourth combination because the offer is only available in the US.

## Quickstart

Use Next.js 16 with the App Router and Turbopack. Start with an app that has a root layout. If you have a pricing page, move it into `app/pricing/[=pricing]/`.

Before the first release, run `pnpm build` and `pnpm pack` in `packages/precompute`. Install the resulting tarball in your app with `pnpm add /path/to/package.tgz`. After release, use:

```sh
pnpm add @flags-sdk/precompute
```

**1. Enable discovery.** The plugin finds each `[=name]` folder and reads its `precompute.ts`.

```ts
// next.config.ts
import { withPrecompute } from '@flags-sdk/precompute/plugin';

export default withPrecompute({});
```

**2. Declare the variants and choose one per request.** This example uses two headers so you can try it locally. In production, use your own market and promotion rules.

```ts
// app/pricing/[=pricing]/precompute.ts
import type { VariantOf } from '@flags-sdk/precompute';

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
import { withPrecomputed } from '@flags-sdk/precompute';

export const config = { matcher: ['/pricing', '/pricing/:pricing'] };
export default withPrecomputed();
```

**4. Render the page.** Next.js supplies `PageProps` and the params for each build. The page can read its variant without reading cookies or headers.

```tsx
// app/pricing/[=pricing]/page.tsx
import { precomputed, staticParams } from '@flags-sdk/precompute';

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

Use precompute when many visitors share a small set of **public** pages. Every possible result must appear in `variants()`. Undeclared results throw. The default limit is 4,096 valid combinations per route, including parent segments. Each extra variant divides cache traffic, even if you skip it at build time.

Keep account data and access checks out of variants. Codes are short, unsigned indexes. Use literal paths and `[=name]` segments for these pages. Ordinary dynamic routes elsewhere in the app still work.

## Guides

- [Choose what to prerender and use ISR](./docs/static-generation.md)
- [Control nested variants and choose which combinations to build](./docs/nesting.md)
- [Keep your existing Proxy and configure matchers](./docs/proxy.md)
- [Generate variants and use the Flags SDK](./docs/variants.md)
- [How discovery, types, and caching work](./docs/architecture.md)

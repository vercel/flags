# Precompute in an existing Next.js app

[Quickstart](../README.md) · [Working Proxy](../../../tests/next-16/proxy.ts) · [Example groups](../../../tests/next-16/variants.ts)

Use the App Router with Turbopack and wrap your config with `withPrecomputedRoutes`.
The plugin reads your declarations at startup. Restart the development server
after changing the routes, registry structure or matchers.

## Combine Precompute with the Flags SDK

Precompute does not require `flags` or `@flags-sdk/next`. If you already use
`withFlags` for flag files, request binding or the flag manifest, keep it.
Wrap the result so Precompute checks the final routes and rewrites:

```ts
// next.config.ts
import { withFlags } from '@flags-sdk/next/plugin';
import { withPrecomputedRoutes } from '@flags-sdk/precompute/next/plugin';

export default withPrecomputedRoutes(withFlags({}));
```

Use the same Proxy wrapper with or without the Flags SDK.

## Share a layout across pages

Suppose the home page and pricing page share a banner and theme. Only pricing
needs discount flags. Put the shared items in `root` and the discounts in
`pricing`, as in [the two-group example](constraints.md).

```text
app/[=root]/layout.tsx                    shared banner and theme
app/[=root]/page.tsx                      /
app/[=root]/pricing/[=pricing]/page.tsx    /pricing
```

Next.js keeps the `=` in the parameter name. The plugin removes the marked
segments to find each public path. Use a different group name for each
segment on a path. An item key must also be unique along that path. A child
can read parent values directly. Siblings can reuse keys.

```tsx
// app/[=root]/layout.tsx
import { notFound } from 'next/navigation';
import { precomputed } from '../../variants';

export const generateStaticParams = precomputed.root.generateStaticParams;

export default async function Layout({ children, params }: LayoutProps<'/[=root]'>) {
  const { banner, theme } = precomputed.root.read(await params, notFound);
  return (
    <section data-theme={theme}>
      {banner && <p>Special offer</p>}
      {children}
    </section>
  );
}
```

Keep your top-level `app/layout.tsx`. Next.js calls the child generator
for each parent variant. The child emits only the pricing parameter.

```tsx
// app/[=root]/pricing/[=pricing]/page.tsx
import { notFound } from 'next/navigation';
import { precomputed } from '../../../../variants';

export const generateStaticParams = precomputed.pricing.generateStaticParams;

export default async function Page({ params }: PageProps<'/[=root]/pricing/[=pricing]'>) {
  const { theme, monthly, yearly } = precomputed.read(await params, notFound);
  return <p data-theme={theme}>{[monthly, yearly].join(', ')}</p>;
}
```

## Keep your Proxy logic

Keep the matchers for your own routes. Add an unconditional matcher for
each public page and one for internal codes at any depth. If you already
have a Proxy, put your logic in the callback.

```ts
// proxy.ts
import { withPrecomputed } from '@flags-sdk/precompute/next';
import { NextResponse } from 'next/server';
import { precomputed } from './variants';

export const config = {
  matcher: ['/', '/pricing', '/old-pricing', '/:path*/flg~:code/:rest*'],
};

export default withPrecomputed(precomputed, async (request, event, next) => {
  if (request.nextUrl.pathname === '/old-pricing') {
    return NextResponse.redirect(new URL('/pricing', request.url));
  }

  const response = await next();
  response.headers.set('x-site', 'shop');
  return response;
});
```

Call `next()` to select a variant for the original path. Returning
`NextResponse.next()` or a custom rewrite skips that selection. The wrapper
rejects direct requests to coded paths before your callback runs.

## Limit build work

Use Incremental Static Regeneration (ISR) to keep build times short when
some variants get little traffic. Keep both markets in `options`. In the
[quickstart](../README.md), replace the page's `generateStaticParams` export
with this filter:

```ts
export const generateStaticParams = precomputed.pricing.staticParams({
  filter: ({ market }) => market === 'US',
});
```

Next.js builds only the US page. The first request with `x-market: DE`
generates the German page. Later requests for Germany reuse the cached page
until it expires or is invalidated. Proxy still selects the market on each
request. Next.js caches the internal variant, not the shared `/pricing` URL.

![Only the US page is built ahead of time. The first request for the German page generates and caches it. Later requests reuse it.](../.github/assets/03-isr.png)

The filter controls **when** a valid page is generated. Use
[constraints](constraints.md) for combinations that should never occur.

Keep the default `dynamicParams = true` in the quickstart. Setting it to
`false` returns 404 for omitted variants. To generate every variant on
first use, [return an empty array from `generateStaticParams`](https://nextjs.org/docs/app/api-reference/functions/generate-static-params#all-paths-at-runtime).
With [Cache Components](https://nextjs.org/docs/app/guides/incremental-static-regeneration-cache-components),
`dynamicParams` is unavailable and `generateStaticParams` must return at
least one parameter set.

## Generate parent and child parameters together

If a parent has no valid child, generating each group separately fails.
Remove the generator from the shared layout. Export the root generator on
the home page and generate complete pairs on the pricing page:

```ts
export const generateStaticParams = precomputed.staticParams(['root', 'pricing']);
```

## Deployment and route limits

- Use a direct `withPrecomputed` export and a named registry export in a local
  module. Use explicit group and item keys and literal matcher entries.
- Use literal public paths, route groups and marked segments under `app` or
  `src/app`. Keep other dynamic parameters outside marked paths. A root
  `[=root]` occupies the same dynamic slot as a sibling `[locale]`.
- Reserve segments starting with `flg~`. Do not rewrite into internal paths
  from another rule. The plugin rejects conflicting or ambiguous local
  rewrite destinations. Keep Proxy URL normalization enabled.
- Run Proxy before cache lookup. The public rewrite uses `private, no-store`.
  The internal variants remain static. Static export cannot run Proxy.
  Check authorization separately at the data source.

See [route discovery](../architecture/route-discovery.md) and
[Proxy behavior](../architecture/proxy.md) for details.

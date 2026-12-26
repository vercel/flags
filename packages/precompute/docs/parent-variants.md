# Restrict child variants by parent values

[Quickstart](../README.md) · [Nested layouts](./nesting.md) · [Build filters](./static-generation.md)

Show trial and discount offers only to signed-out visitors. Put the session state in the layout and the offer on the pricing page. The layout can serve other pages without knowing anything about offers.

| Root: `authenticated` | Pricing: allowed `offer` values | Possible pages |
| --- | --- | ---: |
| `true` | `none` | 1 |
| `false` | `none`, `trial`, `discount` | 3 |

There are **four valid combinations**. The two signed-in promotions are absent from the build and unavailable on demand. The `maxVariants` budget counts four, even if you prerender fewer pages.

## Declare the parent

Start with [the plugin from the quickstart](../README.md#quickstart) and a root layout at `app/layout.tsx`. Use the following files for `/pricing`. This example uses a header to simulate a session locally. In an app, derive the boolean from a verified session. Keep user data and access checks out of these public pages.

```ts
// app/[=root]/precompute.ts
import type { VariantOf } from '@flags-sdk/precompute';

export function variants() {
  return [{ authenticated: true }, { authenticated: false }] as const;
}

export default function precompute(request: Request): VariantOf<typeof variants> {
  return { authenticated: request.headers.get('x-demo-session') === 'on' };
}
```

```tsx
// app/[=root]/layout.tsx
import { staticParams } from '@flags-sdk/precompute';

export const generateStaticParams = staticParams('root');

export default function Layout({ children }: LayoutProps<'/[=root]'>) {
  return children;
}
```

## Declare the child

`Parent<'pricing'>` contains the values from every marked segment above `[=pricing]`. The plugin derives the type from the folder hierarchy. The parent never receives its children's values.

```ts
// app/[=root]/pricing/[=pricing]/precompute.ts
import type { Parent, VariantOf } from '@flags-sdk/precompute';

export function variants({ authenticated }: Parent<'pricing'>) {
  if (authenticated) {
    return [{ offer: 'none' }] as const;
  }
  return [{ offer: 'none' }, { offer: 'trial' }, { offer: 'discount' }] as const;
}

export default function precompute(
  request: Request,
  { authenticated }: Parent<'pricing'>,
): VariantOf<typeof variants> {
  if (authenticated) {
    return { offer: 'none' };
  }
  const offer = request.headers.get('x-offer');
  if (offer === 'trial' || offer === 'discount') {
    return { offer };
  }
  return { offer: 'none' };
}
```

- **At configuration time**, the plugin calls `variants(parent)` for each valid ancestor combination. Return a non-empty list for each one. Use a value such as `none` when no offer applies.
- **At request time**, `precompute(request, parent)` receives the selected ancestor values. Proxy checks its result against the list for those values. If a signed-in request returns `trial`, Proxy throws. TypeScript infers the union of child results; the runtime enforces which pairing is valid.
- **For independent decisions**, omit the parent argument. A zero-argument `variants()` shares one list across parents. A resolver with only `request` can run in parallel with its ancestors. You can opt into either argument separately. Use ordinary required parameters: default parameters and rest arguments can hide the dependency from the plugin.

## Generate and read the pages

Keep the usual `staticParams('pricing')` export. Next.js passes each generated parent to the child generator. The helper returns only the allowed pricing codes for that parent.

```tsx
// app/[=root]/pricing/[=pricing]/page.tsx
import { precomputed, staticParams } from '@flags-sdk/precompute';

export const generateStaticParams = staticParams('pricing');

export default async function Page({
  params,
}: PageProps<'/[=root]/pricing/[=pricing]'>) {
  const { authenticated, offer } = await precomputed(params);
  return <h1>{authenticated ? 'Welcome back' : offer}</h1>;
}
```

```ts
// proxy.ts
import { withPrecomputed } from '@flags-sdk/precompute';

export const config = { matcher: ['/pricing', '/:root/pricing/:pricing'] };
export default withPrecomputed();
```

Run `pnpm next build` and `pnpm next start`. These requests show `trial` and `Welcome back` respectively:

```sh
curl -s -H 'x-offer: trial' http://localhost:3000/pricing
curl -s -H 'x-offer: trial' -H 'x-demo-session: on' http://localhost:3000/pricing
```

## Defer a valid combination

Replace the pricing page's generator to skip the discount page at build time:

```ts
export const generateStaticParams = staticParams('pricing', {
  filter: ({ offer }) => offer !== 'discount',
});
```

The filter runs **after** the parent constraint. It sees one offer for signed-in visitors and three for signed-out visitors. Next.js builds three pages. With on-demand generation enabled, only a signed-out visitor can trigger the fourth page.

If you call the child generator yourself, pass the parent params: `generatePricing({ params })`. See [page-level generation](./nesting.md#choose-a-different-set-of-themes-for-each-page) for an example.

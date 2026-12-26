# Share variants across layouts

[Quickstart](../README.md) · [Proxy](./proxy.md)

Put a decision at the lowest segment that needs it. A theme might apply to the entire site. An annual offer belongs only to pricing.

```text
app/
  [=root]/
    precompute.ts
    layout.tsx
    pricing/
      [=pricing]/
        precompute.ts
        page.tsx
```

Keep the pricing resolver from the quickstart. Add the theme resolver and a layout that generates the root params:

```ts
// app/[=root]/precompute.ts
import type { VariantOf } from '@flags-sdk/next-precompute';

export function variants() {
  return [{ theme: 'light' }, { theme: 'dark' }] as const;
}

export default function precompute(request: Request): VariantOf<typeof variants> {
  return { theme: request.headers.get('x-theme') === 'dark' ? 'dark' : 'light' };
}
```

```tsx
// app/[=root]/layout.tsx
import { precomputed, staticParams } from '@flags-sdk/next-precompute';

export const generateStaticParams = staticParams('root');

export default async function Layout({ children, params }: LayoutProps<'/[=root]'>) {
  const { theme } = await precomputed(params);
  return <div data-theme={theme}>{children}</div>;
}
```

If this is your outermost layout, include `<html>` and `<body>`. The pricing page receives both sets of params:

```tsx
// app/[=root]/pricing/[=pricing]/page.tsx
import { precomputed, staticParams } from '@flags-sdk/next-precompute';

export const generateStaticParams = staticParams('pricing');

export default async function Page({
  params,
}: PageProps<'/[=root]/pricing/[=pricing]'>) {
  const { theme, market, discount } = await precomputed(params);
  return <h1>{theme} / {market} / {discount ? 'Sale' : 'Standard'}</h1>;
}
```

Use `matcher: ['/pricing', '/:root/pricing/:pricing']` in Proxy for this tree. Pass the public path `/pricing` to links. The route literal passed to Next.js types includes the internal segments.

Next.js calls the child generator for each parent path. Two themes and three pricing variants give six possible pages. Each level generates only its own params. The layout never sees a pricing variant.

Segment names must be unique across the app. Each property must belong to one segment on a path. Siblings can reuse property names. Resolvers run independently in parallel. If two decisions depend on each other, declare them together so that you can leave out impossible pairs.

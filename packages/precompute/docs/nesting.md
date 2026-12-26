# Control nested variants and build combinations

[Quickstart](../README.md) · [Static generation](./static-generation.md) · [Proxy](./proxy.md)

Declare valid variants separately for each segment. At build time, Next.js passes the parent’s generated params to the child. **Filter the parent once.** The child only needs to select its own variants.

- [Restrict valid combinations by parent values](./parent-variants.md)
- [Filter each level independently](#which-combinations-does-nextjs-build)
- [Use a parent value in a child filter](#choose-different-prices-to-build-for-each-theme)
- [Let each page choose its own parent variants](#choose-a-different-set-of-themes-for-each-page)

## Set up the layout and page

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
import type { VariantOf } from '@flags-sdk/precompute';

export function variants() {
  return [{ theme: 'light' }, { theme: 'dark' }] as const;
}

export default function precompute(request: Request): VariantOf<typeof variants> {
  return { theme: request.headers.get('x-theme') === 'dark' ? 'dark' : 'light' };
}
```

```tsx
// app/[=root]/layout.tsx
import { precomputed, staticParams } from '@flags-sdk/precompute';

export const generateStaticParams = staticParams('root');

export default async function Layout({ children, params }: LayoutProps<'/[=root]'>) {
  const { theme } = await precomputed(params);
  return <div data-theme={theme}>{children}</div>;
}
```

If this is your outermost layout, include `<html>` and `<body>`. The pricing page receives both sets of params:

```tsx
// app/[=root]/pricing/[=pricing]/page.tsx
import { precomputed, staticParams } from '@flags-sdk/precompute';

export const generateStaticParams = staticParams('pricing');

export default async function Page({
  params,
}: PageProps<'/[=root]/pricing/[=pricing]'>) {
  const { theme, market, discount } = await precomputed(params);
  return <h1>{theme} / {market} / {discount ? 'Sale' : 'Standard'}</h1>;
}
```

Use `matcher: ['/pricing', '/:root/pricing/:pricing']` in Proxy for this tree. Pass the public path `/pricing` to links. The route literal passed to Next.js types includes the internal segments.

## Which combinations are valid?

In this example, both `variants()` functions take no arguments. Every theme can pair with every pricing variant. The plugin reads the pricing list once per configuration load. Two themes and three pricing variants give **six possible pages** for `/pricing`. The `maxVariants` limit counts all six, even if you build only one.

If a pairing must **never** occur, use [`variants(parent)` to restrict the child list](./parent-variants.md). The plugin counts the allowed children for each parent and adds those counts together. A build filter alone cannot enforce this rule.

Proxy runs independent resolvers in parallel. A resolver that declares `precompute(request, parent)` waits for its ancestors. The layout reads only `theme`. The pricing page reads `theme`, `market` and `discount`. Use unique segment names across the app and distinct property names along each path. Siblings can reuse property names.

## Which combinations does Next.js build?

**The child does not repeat the parent filter.** When both levels export `generateStaticParams`, [Next.js calls the child generator once per set of params the parent returns](https://nextjs.org/docs/app/api-reference/functions/generate-static-params#generate-params-from-the-top-down). It merges each child result with that parent. With more levels, the child runs once per combination of its ancestors' generated params.

For example, replace the two `generateStaticParams` exports above with these:

```ts
// app/[=root]/layout.tsx
export const generateStaticParams = staticParams('root', {
  filter: ({ theme }) => theme === 'light',
});
```

```ts
// app/[=root]/pricing/[=pricing]/page.tsx
export const generateStaticParams = staticParams('pricing', {
  filter: ({ market }) => market === 'US',
});
```

The layout returns one theme. Next.js calls the pricing generator once. It checks all three pricing variants and returns the two US variants. Next.js builds **light / US / standard** and **light / US / sale**. If the layout returns both themes, the pricing generator runs twice and checks all three variants each time.

| Layout selects | Pricing selects | Calls to the pricing generator | Complete pages built |
| --- | --- | ---: | ---: |
| Both themes | All prices | 2 | 6 |
| Both themes | US only | 2 | 4 |
| Light only | All prices | 1 | 3 |
| Light only | US only | 1 | 2 |

A layout filter affects every page below that layout. A pricing filter affects only the pricing branch. It cannot add back a theme that the layout omitted or change the build for a sibling page. With [on-demand generation](./static-generation.md) enabled, all six combinations remain available to visitors.

## Choose different prices to build for each theme

The `filter` callback only receives a variant from its own segment. To use a parent value, write the child `generateStaticParams` function yourself. Next.js supplies the parent's params as a plain object. Decode them with `precomputed(params)` and use the result in the filter.

Keep `staticParams('root')` in the layout so it generates both themes. Replace the pricing page's generator with:

```ts
export async function generateStaticParams({
  params,
}: {
  params: Awaited<LayoutProps<'/[=root]'>['params']>;
}) {
  const { theme } = await precomputed(params);
  const generatePricing = staticParams('pricing', {
    filter: ({ market }) => theme === 'light' || market === 'US',
  });

  return generatePricing({ params });
}
```

This builds all three prices for light mode and only the two US prices for dark mode. The child returns only pricing params. Next.js adds the theme. The dark German page can still render on demand.

## Choose a different set of themes for each page

Suppose pricing needs only light pages at build time, but another page needs both themes. With Cache Components, returning `[]` from the pricing generator for a dark parent causes a build error. Instead, [generate both segments in the page](https://nextjs.org/docs/app/api-reference/functions/generate-static-params#generate-params-from-the-bottom-up).

Remove the `generateStaticParams` export from the shared layout. Keep its `precompute.ts` and its call to `precomputed(params)`. Each page now supplies its own root params. In the pricing page, use:

```ts
export function generateStaticParams() {
  const generateRoots = staticParams('root', {
    filter: ({ theme }) => theme === 'light',
  });
  const generatePricing = staticParams('pricing');

  return generateRoots().flatMap((root) =>
    generatePricing({ params: root }).map((pricing) => ({ ...root, ...pricing })),
  );
}
```

Pass the generated root params to the child helper so it can apply any parent constraints. This builds three light pricing pages. A sibling page that only needs the root segment can export `generateStaticParams = staticParams('root')` to build both themes.

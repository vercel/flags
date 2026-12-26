# Choose what to prerender

[Quickstart](../README.md) · [Nested layouts](./nesting.md)

`variants()` answers **what can a visitor see?** `generateStaticParams` answers **which of those pages should we build now?** Keep these decisions separate so you can tune build time without changing an experiment.

## Prerender the popular variants

Suppose most visitors to the [pricing example](../README.md#example) are in the US. Replace the page's `generateStaticParams` export with:

```ts
export const generateStaticParams = staticParams('pricing', {
  filter: ({ market }) => market === 'US',
});
```

Next.js prerenders the two US pages at build time. With on-demand static generation enabled, the first German request renders the third page. Next.js caches it for later requests. Changing the filter never changes the code assigned to a variant.

For a route without Cache Components you can return no paths at build time with `filter: () => false`. With Cache Components, generate at least one path. Leave dynamic params enabled for on-demand generation. Setting `dynamicParams = false` where supported makes excluded paths return 404.

## Nested segments

When a layout and page both export `generateStaticParams`, Next.js runs the page generator once per set of params the layout returns. If the layout selects two themes and the page selects two US prices, Next.js builds four pages. Apply the theme filter only in the layout.

If the child declares [`variants(parent)`](./parent-variants.md), `staticParams` first selects the allowed child list for that parent. The build filter can only narrow that list. It cannot add an excluded variant.

See [nested combinations](./nesting.md) for how to vary a child filter by parent or let each page choose its own parent variants.

## Check the result

1. Run `next build` and check the concrete paths under the dynamic route.
2. Run `next start`. Request the public path twice with the same assignment.
3. Inspect the Next.js cache status where available. In our Next.js 16 fixture, the first uncached request returns `x-nextjs-cache: MISS` and the second returns `HIT`. Development mode does not reproduce production caching.

Awaiting `params` lets Next.js render with the known build parameters. Reading request headers in the page itself can require request-time rendering. Read request data in the resolver instead.

## Revalidation and cost

Next.js controls [on-demand generation](https://nextjs.org/docs/app/api-reference/functions/generate-static-params) and [ISR](https://nextjs.org/docs/app/guides/incremental-static-regeneration). Use the cache and revalidation APIs supported by your Next.js configuration to refresh page content. Revalidation does not re-run `variants()` or `generateStaticParams`. Deploy a new build to change the set of variants.

The filter operates on an already declared list. It reduces the number of pages built, not the number of possible cache entries. If there are too many combinations, [reduce the list at its source](./variants.md).

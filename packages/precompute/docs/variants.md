# Define the set of possible results

[Quickstart](../README.md) · [Build filters](./static-generation.md) · [Nested combinations](./nesting.md#which-combinations-are-valid)

Each `precompute.ts` exports two functions. `variants()` returns a non-empty array of distinct JSON objects. The default export takes a Web `Request` and returns one of those objects. Both functions can be async.

Use `as const` on a literal list and annotate the resolver with `VariantOf<typeof variants>`. This preserves relationships between properties. In the pricing example, when `market` is `'DE'`, TypeScript knows `discount` is `false`. The runtime checks the complete result even if TypeScript only knows the fields are strings and booleans.

When a child depends on a layout decision, [declare `variants(parent)` and read `precompute(request, parent)`](./parent-variants.md). For example, you can exclude trial offers for signed-in visitors.

## Generate only valid variants

Generate related options together. This example adds two offers only in markets where they are available. It never allocates an array of invalid combinations.

```ts
export function variants() {
  const markets = ['US', 'DE', 'FR'] as const;
  return markets.flatMap((market) => {
    const offers = market === 'US' ? [false, true] : [false];
    return offers.map((discount) => ({ market, discount }));
  });
}
```

A generator can infer a wider type than a literal list. The runtime still rejects an undeclared result. If your app already has a constraint solver, call it from `variants()` and return its valid assignments as an array. The package does not require a particular solver.

Keep the output deterministic. Use plain JSON values, including nested objects and arrays. Object property order does not matter. Array order does. Avoid dates, functions, undefined, non-finite numbers and user identifiers.

## Use a Flags SDK flag

If your app already uses the Flags SDK on the `standard` branch, compose the plugins:

```ts
import { withFlags } from '@flags-sdk/next/plugin';
import { withPrecompute } from '@flags-sdk/precompute/plugin';

export default withPrecompute(withFlags({}));
```

Keep the pricing list from the quickstart. Replace only the resolver. Here `showDiscount` is an existing boolean flag.

```ts
export default async function precompute(
  request: Request,
): Promise<VariantOf<typeof variants>> {
  if (request.headers.get('x-market') === 'DE') {
    return { market: 'DE', discount: false };
  }

  const { showDiscount } = await import('@/pricing.flags');
  return { market: 'US', discount: await showDiscount(request) };
}
```

The plugin loads the module in Node.js to read `variants()` before Next.js bundles the app. Put imports that require Next.js, a custom loader, or a provider inside the resolver. The page reads the selected variant and does not evaluate the flag again. Your provider may still need its own credentials.

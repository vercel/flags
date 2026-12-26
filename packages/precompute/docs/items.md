# Use flags and custom items together

[Quickstart](../README.md) · [Core API](core.md) · [Working example](../../../tests/next-16/variants.ts)

An item answers one question about the request. Its property name becomes
the key you read in the page. Its options are all the answers the build can
prepare. Put items that vary together on the same page in a group.

## Use a flag directly

If your app already exports a boolean `banner` flag, you can use it as is.
Keep the registry in a separate module. A `.flags.ts` module exports flags only.

```ts
// variants.ts
import { definePrecomputed } from '@flags-sdk/precompute';
import { banner } from './shop.flags';

export const precomputed = definePrecomputed({
  pricing: { banner },
});
```

The page reads `banner` from `precomputed.pricing.read(await params, notFound)`.
Proxy calls the flag with the current request. The page does not evaluate it
a second time.

A boolean flag without options gets `[false, true]`. Declare the options for
other flag types. If a flag can return values outside the list, map those
values to a small set of display choices before you precompute them.

## Ask the same flag two questions

Suppose the `discount` flag uses the billing cycle in its evaluation context.
Bind the cycle separately for each price:

```ts
// variants.ts
import { definePrecomputed, item } from '@flags-sdk/precompute';
import { discount } from './shop.flags';

export const precomputed = definePrecomputed({
  pricing: {
    monthly: item(discount, { evaluationContext: { cycle: 'month' } }),
    yearly: item(discount, { evaluationContext: { cycle: 'year' } }),
  },
});
```

The page now gets two independent booleans. If the offers are mutually
exclusive, [declare that rule](constraints.md) so the build can skip the
variant where both are active.

Use `input` instead of `evaluationContext` if the flag's source should build
the context. For example, `item(discount, { input: { cycle: 'month' } })`
works with a source that expects that input. A flag with required input
needs one of these two bindings. You can also pass `ignoreOverrides: true`.
The SDK supplies the current request.

## Compute just what you display

If the page only needs a label, store one label instead of all the inputs
that produced it. A resolver can be async and can use multiple flags or no
flags at all.

```ts
import { item } from '@flags-sdk/precompute';

const theme = item({
  options: ['light', 'dark'],
  resolve: ({ request }) =>
    request.headers.get('x-theme') === 'dark' ? 'dark' : 'light',
});
```

The result is callable: `await theme(request)`. To precompute it, put `theme`
in a group. Use a nonempty list of distinct JSON values. An unlisted result
fails resolution. Avoid putting raw request values, such as user IDs, in
the list. Every additional independent option multiplies the page count.

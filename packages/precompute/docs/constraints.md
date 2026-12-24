# Build only the variants that can occur

[Quickstart](../README.md) · [Nested pages](nextjs.md) · [Working definitions](../../../tests/next-16/variants.ts)

## Offer a discount in one market

Start with the [two currencies in the quickstart](../README.md). Suppose a
boolean `discount` flag offers 20% off to some US visitors. In Germany it
always returns `false`. The three possible prices are $100, $80 and €90.

![Next.js builds two US pages at $100 and $80, and one German page at €90. It skips the discounted German page.](../.github/assets/04-constraints.png)

Keep the existing market resolver. Add the flag and tell the build which
combination it can skip:

```ts
import { definePrecomputed, item } from '@flags-sdk/precompute';
import { discount } from './shop.flags';

export const precomputed = definePrecomputed(
  {
    pricing: {
      market: item({
        options: ['US', 'DE'],
        resolve: ({ request }) =>
          request.headers.get('x-market') === 'DE' ? 'DE' : 'US',
      }),
      discount,
    },
  },
  {
    constraints: [{ forbid: { pricing: { market: 'DE', discount: true } } }],
  },
);
```

In the page, read both values and render the matching price:

```tsx
const { market, discount } = precomputed.pricing.read(await params, notFound);
if (market === 'DE') {
  return <h1>€90 a month</h1>;
}
return <h1>{discount ? '$80 a month' : '$100 a month'}</h1>;
```

The flag must already use the same market decision. The rule saves one
static page. It does not turn off the discount for German visitors.
If the flag returns `true` for Germany, resolution fails.

## Combine rules across nested pages

A pricing page has a banner, a theme and two discounts. Each has two possible
values. A build that treats them all as independent produces 16 pages.
Three rules cut that to **8 pages**.

## Describe the rules

In this example, `banner` is a boolean flag and `discount` is a boolean flag
that takes a billing cycle in its evaluation context. Their decisions must
already satisfy the rules. Precompute can check the decisions but cannot
infer the relationships from the flags.

```ts
// variants.ts
import { definePrecomputed, item } from '@flags-sdk/precompute';
import { banner, discount } from './shop.flags';

export const precomputed = definePrecomputed(
  {
    root: {
      banner,
      theme: item({
        options: ['light', 'dark'],
        resolve: ({ request }) =>
          request.headers.get('x-demo-theme') === 'dark' ? 'dark' : 'light',
      }),
    },
    pricing: {
      monthly: item(discount, { evaluationContext: { cycle: 'month' } }),
      yearly: item(discount, { evaluationContext: { cycle: 'year' } }),
    },
  },
  {
    constraints: [
      { when: { pricing: { monthly: true } }, requires: { root: { banner: true } } },
      { forbid: { root: { theme: 'dark' }, pricing: { yearly: true } } },
      { forbid: { pricing: { monthly: true, yearly: true } } },
    ],
  },
);
```

Monthly requires the banner. Yearly is unavailable in dark mode. The two
discounts cannot run together. The banner alone does not imply a discount.

| Banner | Theme | Possible discounts | Pages |
| --- | --- | --- | ---: |
| Off | Light | None, yearly | 2 |
| Off | Dark | None | 1 |
| On | Light | None, monthly, yearly | 3 |
| On | Dark | None, monthly | 2 |

## Choose a rule

- **`when` and `requires`:** If all the conditions match, all required values must match.
- **`forbid`:** Exclude any combination that matches all the specified values.
- **`allowed`:** List the valid combinations when that is easier than listing exceptions.

For example, to require exactly one discount on a different promotion, use
this rule on its own:

```ts
const constraints = [
  {
    allowed: [
      { pricing: { monthly: true, yearly: false } },
      { pricing: { monthly: false, yearly: true } },
    ],
  },
];
```

Every row in a table must name the same items. Other items can vary freely.
All active rules must hold. A rule applies only when every group it mentions
is present, so the pricing rules do not restrict the home page.

## What gets checked

TypeScript infers group names, keys and values. If you store rules separately,
import `type Constraint` and use
`as const satisfies readonly Constraint<typeof definitions>[]` with your
group definitions. The registry also checks the declared options at runtime.

If a request violates a rule, `resolve` throws `ConstraintViolationError`
before the rewrite. It never changes a flag value to make a rule pass.
To limit build time without restricting real requests, use a
[build filter](nextjs.md#limit-build-work) instead.

See [how the solver prunes combinations](../architecture/constraint-solver.md).

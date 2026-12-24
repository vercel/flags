# @flags-sdk/precompute

Resolve a finite set of request values into short route codes. The core package has no dependency on a framework or a flag provider. Use flags directly alongside callable items. The package does not import the Flags SDK.

```ts
import { definePrecomputed, item } from '@flags-sdk/precompute';
import { banner, discount } from './shop.flags';

export const precomputed = definePrecomputed({
  root: {
    banner,
    theme: item({
      options: ['light', 'dark'],
      resolve: ({ request }) =>
        request.headers.get('x-theme') === 'dark' ? 'dark' : 'light',
    }),
  },
  pricing: {
    monthly: item(discount, { evaluationContext: { cycle: 'month' } }),
    yearly: item(discount, { evaluationContext: { cycle: 'year' } }),
  },
}, {
  constraints: [
    { when: { pricing: { monthly: true } }, requires: { root: { banner: true } } },
    { forbid: { root: { theme: 'dark' }, pricing: { yearly: true } } },
    { forbid: { pricing: { monthly: true, yearly: true } } },
  ],
});
```

The property name is the item key. Both a flag and the function returned by `item` accept a request. For custom logic, `item({ options, resolve })` attaches the finite options to the function. A resolver can be async. It receives the current Web Request. It can also combine several flags into one value. Only the index of a matching option enters the code. An unlisted value is an error.

Use the flag directly when it only needs the request. A flag supplies its declared option values or, for a boolean without options, both booleans. Use `item(flag, options)` to bind `input` or `evaluationContext` and optionally `ignoreOverrides`. A flag with a required input needs that input or an explicit context. Two items can use the same flag with different contexts.

A **group** generates one code for each combination of its items. Order matters: keep item and option order consistent between the build and the server. Clear old variant caches when the definitions change.

- `precomputed.pricing.generateStaticParams()` returns an array of `{ '=pricing': code }` objects without running any resolvers.
- `precomputed.pricing.staticParams({ filter: values => values.yearly })` returns a generator for a subset. This limits build work, not request-time values.
- `await precomputed.resolve(['root', 'pricing'], request)` returns `{ root: code, pricing: code }`. The framework puts the codes into route parameters.
- `precomputed.pricing.read(params)` reads one group. `precomputed.read(params)` merges all groups identified by `=` keys in the parameters. Both throw `InvalidCodeError` for invalid codes. Pass a second argument such as Next.js's `notFound` to handle them instead.

An item key must be unique along a route, not across the entire registry. Siblings can reuse keys. A child reads inherited items from the parent's code. A route with two root variants and four pricing variants has eight pricing combinations.

## Constraints

The example above has four root variants and four discount combinations. The rules reduce 16 possible pricing pages to eight. A rule applies only when all groups it mentions are present. It does not restrict a sibling page that has no pricing group.

- `when` and `requires`: If every condition matches, all required values must match.
- `forbid`: Exclude assignments that match all specified values.
- `allowed`: Permit only the listed rows for a set of items. Each row must name the same items. Other items remain independent. For example, to require exactly one discount:

```ts
{
  allowed: [
    { pricing: { monthly: true, yearly: false } },
    { pricing: { monthly: false, yearly: true } },
  ],
}
```

TypeScript infers names and values from the definitions. For a separate rule list, use `as const satisfies readonly Constraint<typeof definitions>[]`. The registry validates all rules against declared options, including flags whose TypeScript type is wider than their options.

For nested routes, export the parent's and child's `generateStaticParams` functions as usual. The child receives `{ params }` from Next.js, fixes the parent's values, and emits only the child's code. The solver discards incompatible branches before it constructs the list. A build filter runs after the rules.

If some parent has no valid child, the generator reports an error. Next.js with Cache Components cannot drop that parent by returning an empty child list. Instead, let the leaf page generate both parameters and remove the parent generator from its shared layout. An index page can still generate just the root group:

```ts
// app/[=root]/pricing/[=pricing]/page.tsx
export const generateStaticParams = precomputed.staticParams(['root', 'pricing']);
```

Declare only relationships that hold for actual requests. The solver never changes provider decisions. If a request violates a rule, `resolve` throws `ConstraintViolationError` before any rewrite. Reads also check rules for the groups present in the supplied params. Pass `notFound` as the second argument to `read` to handle a conflicting code combination.

Codes are public, unsigned indexes. They do not prove assignment or authorize access to data. The integration must reject direct requests to coded URLs before serving cached variants. See [Next.js integration](https://github.com/vercel/flags/tree/standard/packages/framework-next#precomputed-pages).

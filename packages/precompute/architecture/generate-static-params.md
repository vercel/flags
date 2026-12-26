# generateStaticParams and reads

[Architecture index](README.md) · [Registry](../src/index.ts) · [Generation tests](../src/constraints.test.ts) · [Next.js generation order](https://nextjs.org/docs/app/api-reference/functions/generate-static-params#multiple-dynamic-segments-in-a-route)

## Let the app choose where to generate

The [root layout](../../../tests/next-16/app/variants/%5B%3Droot%5D/layout.tsx)
exports `precomputed.root.generateStaticParams`. The [pricing page](../../../tests/next-16/app/variants/%5B%3Droot%5D/pricing/%5B%3Dpricing%5D/page.tsx)
exports `precomputed.pricing.generateStaticParams`. Each is a function reference,
not the result of a call. This avoids handwritten codes and keeps the choice
to prerender in the app. The plugin does not inject route exports.

Next calls the child generator for each parent result. It merges child keys
over parent keys. A child that returns the parent key could replace the
assignment the layout used. The registry prevents repeated groups and emits
only the requested parameters.

| Phase | Example |
| --- | --- |
| Parent emits | `{ '=root': 'flg~1~1-1' }` (banner on, dark) |
| Child receives | `{ params: { '=root': 'flg~1~1-1' } }` |
| Child returns | `[{ '=pricing': 'flg~1~0-0' }, { '=pricing': 'flg~1~1-0' }]` |
| Next merges | Two pricing pages with the same fixed root |

The registry decodes the inherited parameters and only searches the child
variables. It does not run a resolver or fetch provider values. Both the
generator and request path use the [same encoding](codes-and-caching.md).
The [solver](constraint-solver.md) decides which combinations are legal.

## When a parent has no compatible child

A root assignment can be valid for the home page but impossible on pricing.
Do not remove it from every page. Do not return an empty list to try to drop
that parent. In Next.js 16.4.6 with Cache Components this can fail the build.
Other configurations can carry the parent forward. Check
`next/dist/build/static-paths/app.js` in the fixture's installed Next version
when changing this integration.

The registry throws when the solver finds no solution. Move generation out
of the shared layout. Export the root generator on the index page and this
joint generator on the pricing leaf:

```ts
export const generateStaticParams = precomputed.staticParams(['root', 'pricing']);
```

The leaf now chooses complete pairs. A parent without a valid pricing child
never enters the pricing list. The index still gets every valid root.

`group.staticParams({ filter })` serves a different purpose: reducing build
work. The filter runs after the solver finds a valid assignment. It can
exclude every result without triggering the solver's no-solution error.
Next's empty-list restrictions still apply. A filter never limits valid
request values. Express business invariants as constraints.

## Reading a page

Use `precomputed.root.read(await params, notFound)` for just the root values.
Use `precomputed.read(await params, notFound)` to merge the groups present in
the route. Concrete Next parameter types determine the result type. Pass
all available parameters so cross-group rules can run. A group read returns
only its items but validates all groups supplied.

Malformed codes and conflicting values invoke the optional invalid-result
callback. Without it the core throws. Hierarchy errors indicate a configuration
mistake. Reads never fall back to a fresh evaluation: doing so could change
the variant and make a static render depend on the request.

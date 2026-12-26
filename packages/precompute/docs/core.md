# Use Precompute without Next.js

[Quickstart](../README.md) · [Items and flags](items.md) · [Constraints](constraints.md)

The core package needs only a Web Request. It has no runtime dependency on
Next.js or the Flags SDK. Supply the routing and caching behavior in your
framework.

## Follow one value from build to render

```ts
import { definePrecomputed, item } from '@flags-sdk/precompute';

const pages = definePrecomputed({
  pricing: {
    billing: item({
      options: ['monthly', 'yearly'],
      resolve: ({ request }) =>
        new URL(request.url).searchParams.get('billing') === 'yearly'
          ? 'yearly'
          : 'monthly',
    }),
  },
});

// Build: enumerate the two variants without calling the resolver.
const variants = await pages.pricing.generateStaticParams();
// [{ '=pricing': 'flg~1~0' }, { '=pricing': 'flg~1~1' }]

// Request: select one of those variants.
const request = new Request('https://example.com/pricing?billing=yearly');
const code = await pages.pricing.resolve(request);
// 'flg~1~1'

// Render: read the same value without the request.
const { billing } = pages.pricing.read({ '=pricing': code });
// 'yearly'
```

During a static build, call `read` for each generated parameter object and
store the rendered output. At request time, use `resolve` to select the
stored output. The last call above illustrates the mapping. You can skip
it when serving a cached page.

## Working with groups

| To… | Use |
| --- | --- |
| Generate all permitted variants of one group | `await pages.pricing.generateStaticParams()` |
| Prerender only some valid variants | `await pages.pricing.staticParams({ filter: v => v.billing === 'yearly' })()` |
| Resolve several groups on one request | `await pages.resolve(['root', 'pricing'], request)` |
| Generate multiple parameters together | `await pages.staticParams(['root', 'pricing'])()` |
| Read one group | `pages.pricing.read(params)` |
| Read all groups in the route | `pages.read(params)` |

The multi-group calls assume a registry with both `root` and `pricing`.
`resolve` returns codes keyed by group name, such as `{ root, pricing }`.
Route parameters use `{ '=root': root, '=pricing': pricing }`. Pass all the
parameters to `read` so it can check rules across groups.

## Routing contract

Codes are public indexes. Keep item and option order consistent between
build and runtime. Clear stale variants when definitions change. Do not
parse codes yourself, use them for authorization, or let a visitor select
an internal variant directly. Resolve the public request before serving
cached content. See [codes and caching](../architecture/codes-and-caching.md).

A malformed code raises `InvalidCodeError`. A combination that breaks a
rule raises `ConstraintViolationError`. To map either read error to your
framework's not-found response, pass a function that throws or otherwise
never returns as the second argument to `read`. Treat configuration errors
and unlisted resolver results as application errors.

# Proxy integration

[Architecture index](README.md) · [Wrapper](../../framework-next/src/precomputed.ts) · [Wrapper test](../../framework-next/src/precomputed.test.ts) · [Example Proxy](../../../tests/next-16/proxy.ts)

## Order matters

The customer exports `withPrecomputed(precomputed)` or supplies a second
argument, `async (request, event, next) => { … }`. There is one Proxy entry
point. The wrapper needs the [route manifest](route-discovery.md) from
`withFlags` and throws if it is absent.

1. **Before application code**, clone `request.nextUrl`, remove a trailing
   slash for lookup and check for segments beginning with `flg~`. Return
   an uncached 404 for a direct code request. Do this before customer logic
   and evaluation, even if the code names a real static variant. Neither
   a static page nor a cache hit can establish how a visitor got there.
2. **In the handler**, the customer can return early or call `next(init)`.
   The wrapper calls `next()` itself when no handler is supplied. This
   lets an app redirect before doing any provider work.
3. **At continuation**, use the original public path. Unregistered paths
   get `NextResponse.next(init)`. For a registered path, resolve all groups
   together and reuse the promise across calls to `next` in this request.
   Insert the codes into the template and issue a single rewrite. Changing
   the cloned pathname preserves the query. The [cache policy](codes-and-caching.md)
   applies to the public response.
4. **After a customer handler returns**, check `x-middleware-rewrite`.
   Reject a coded destination unless it matches the one produced by this
   request's continuation. This check also applies on extra customer matchers.
   The header is a Next.js implementation detail. Recheck it on upgrades.

## What the callback can do today

| Customer action | Result |
| --- | --- |
| `return next()` on `/variants/pricing` | Resolve root and pricing and select one variant. |
| `const response = await next()`, then set a cookie or header and return it | The customer can modify the selected response. |
| `return NextResponse.next()` | Ordinary continuation. It does not select a variant. |
| Return a redirect, denial or other response without calling `next` | No resolver runs. |
| Rewrite `/plans` to `/variants/pricing` | Return the public rewrite as supplied. No second selection pass. |
| Supply a custom rewrite to a coded path | Deny it unless it matches the SDK destination above. |

`next(init)` passes init to Next. The resolver receives the incoming request,
not a reconstructed request from init. There is no cross-request memoization
in this wrapper. Keep assignment stable across separate requests for shared
layouts, including prefetch and navigation.

## Open: follow a customer's final destination?

An alternative is to run the inbound guard, let an existing Proxy return a
response and select a variant for its final same-origin rewrite. Then
`/plans` could select pricing, even though `/plans` is not itself a marked
page. The app would still need a matcher for `/plans`. This is a proposal.

Before replacing the continuation, specify how to distinguish normal
continuation from an early response, reject customer-supplied codes, avoid a
second evaluation, and preserve query parameters, headers, cookies and request
overrides. Keep redirects and external rewrites distinct. Test all cases
against the installed Next.js version.

[Config rewrites run after Proxy](https://nextjs.org/docs/app/api-reference/file-conventions/proxy#execution-order).
The wrapper cannot see their final result. `checkedRewrites` inspects local
destinations at configuration time and rejects competing code writers and
ambiguous parameters on a matching path. It is a conservative check, not a
simulation of every host's routing rules.

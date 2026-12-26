# Integrate an existing Proxy

[Quickstart](../README.md) · [Nested layouts](./nesting.md)

Keep the app's `proxy.ts` next to `app/`, or use `src/proxy.ts` for `src/app/`. Wrap your existing handler. Use the supplied `next()` wherever the request should continue to a precomputed page.

```ts
import { withPrecomputed } from '@flags-sdk/precompute';
import { NextResponse } from 'next/server';

export const config = {
  matcher: ['/pricing', '/pricing/:pricing', '/old-pricing'],
};

export default withPrecomputed(async (request, event, next) => {
  if (request.nextUrl.pathname === '/old-pricing') {
    return NextResponse.redirect(new URL('/pricing', request.url));
  }

  const response = await next();
  response.headers.set('x-site', 'store');
  return response;
});
```

## Execution order

1. The wrapper checks for incoming `flg~` code segments before the app handler runs. It returns 404 for direct variant requests.
2. Your handler can return a redirect or response immediately. No resolver runs on that branch.
3. `await next()` selects the variant for the **original public path** and returns a rewrite. On unrelated paths it returns `NextResponse.next()`. You can pass Next.js response options to `next()` and add cookies or headers to the result.
4. The wrapper checks for custom rewrites that supply a code. Return the response from `next()` to keep its rewrite and cache policy.

If a child depends on the parent selection, [declare a second resolver parameter](./parent-variants.md). The wrapper validates both the child value and its pairing with the selected ancestors before rewriting.

A direct `NextResponse.next()` bypasses selection. A custom rewrite to another public URL does not run Proxy a second time. Redirect to that URL if it needs its own selection. Keep internal paths out of `next.config` rewrites. The plugin rejects explicit code destinations and dynamic destinations it cannot verify near a code segment.

## Matchers

For each page, remove the marked segments for the public matcher. Replace each `[=name]` with `:name` for the internal matcher. Omit route groups in both.

| App route | Public | Internal |
| --- | --- | --- |
| `/[=home]` | `/` | `/:home` |
| `/pricing/[=pricing]` | `/pricing` | `/pricing/:pricing` |
| `/[=root]/pricing/[=pricing]` | `/pricing` | `/:root/pricing/:pricing` |

Next.js reads matchers statically. Export `withPrecomputed(...)` directly and use literal matcher entries. Conditional matchers can coexist with these entries but cannot replace them. The build reports missing entries. A broader wildcard does not satisfy the check.

Matching the internal shape covers percent-encoded codes too. It can also match ordinary sibling URLs of that shape. For example, `/:home` matches all one-segment paths. Put a segment under a literal prefix where possible to reduce Proxy traffic.

## Cache boundary

The public response uses `Cache-Control: private, no-store`. A shared cache keyed only by `/pricing` could return one visitor's assignment to another. Next.js can still reuse the static page behind the rewrite. Delivery from a CDN depends on the host running Proxy before the variant cache and distinguishing rewritten destinations.

Use this for public content. A variant code has no signature or encryption. The wrapper controls routing through this app. It cannot enforce permissions on data or control upstream rewrites.

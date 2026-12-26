# Precompute architecture

Start here when changing `@flags-sdk/precompute`, the Next.js integration, or the
`[=group]` example. For the public API, see the [package README](../README.md).
These notes explain which decisions belong to each layer and why.

The goal is to serve a static page selected for the current request, without a
signing key, a generated `proxy.ts`, or a Proxy invocation on every page. A
variant is **public UI**. A code identifies cached output. It is never proof of
a visitor's identity or permission to see protected data.

| If you need to change… | Read first |
| --- | --- |
| Direct flags, callable items, input or override handling | [Flags SDK compatibility](flags-sdk-compatibility.md) |
| Group names, nested segments, static analysis or matchers | [Route discovery and build checks](route-discovery.md) |
| Request order, customer handlers, redirects or rewrites | [Proxy integration](proxy.md) |
| Option order, code versions, cache behavior or migration | [Codes and caching](codes-and-caching.md) |
| Parent assignments, build filters or rendering | [generateStaticParams and reads](generate-static-params.md) |
| Typed rules, pruning or conflicting assignments | [Constraint solver](constraint-solver.md) |
| Reproducing the example or checking a change | [Verification and open work](verification.md) |

## One request in an app that also uses flags

Use the [actual definitions](../../../tests/next-16/variants.ts) throughout these
notes. For `/variants/pricing` with `x-demo-banner: on`, `x-demo-theme: dark` and
`x-demo-cycle: month`:

1. At configuration time, `withPrecomputedRoutes` maps the public path to
   `variants/[=root]/pricing/[=pricing]`. It checks the app's declarations
   without importing the provider.
2. At build time, the root and pricing generators enumerate compatible options.
   They do not need the request. The combination below is one of eight pages.
3. At request time, `withPrecomputed` checks the incoming path. The app calls
   `next()`. The core evaluates the named items. The Flags SDK handles the
   banner and discount decisions; a custom item chooses the theme.
4. The results are `{ banner: true, theme: 'dark' }` and
   `{ monthly: true, yearly: false }`. The core validates the rules and encodes
   both groups. Proxy rewrites once to
   `/variants/flg~1~1-1/pricing/flg~1~1-0`. The browser keeps the public URL.
5. The layout and page read the parameters when Next renders the variant.
   On a cache hit the page may never execute. A direct request for that same
   internal path must stop at Proxy, even if the code is valid.

## Where decisions belong

- `flags` owns provider calls, overrides and reporting. It still owns the
  [signed precompute API](../../flags/src/precompute.ts).
- `@flags-sdk/precompute` owns finite values, rules and the code format.
  A framework supplies a Web Request and route parameters.
- `@flags-sdk/precompute/next/plugin` owns route discovery and build checks.
  `@flags-sdk/precompute/next` owns Proxy behavior. Both ship in Precompute.
- `@flags-sdk/next` supplies the optional Flags SDK integration. Only apps
  that use it need to compose the two plugins. The application owns its
  Proxy, route exports and authorization policy.

When changing a contract, update its decision note and the linked checks
together. Keep proposed behavior separate from behavior a test demonstrates.

# Route discovery and build checks

[Architecture index](README.md) · [Plugin](../../framework-next/src/plugin.ts) · [Discovery and analysis](../../framework-next/src/precomputed-routes.ts) · [Tests](../../framework-next/src/precomputed-routes.test.ts)

## Why two markers

`[=pricing]` is a filesystem convention. Next treats it as a dynamic
parameter named `=pricing`. It marks the group for discovery and for typed
reads. A name such as `[pricingCode]` would look just like `[countryCode]`.
A dedicated `precomputed/` folder would require moving the app's pages. The
marker lets existing layouts keep their hierarchy. The choice of `=` is an
SDK convention, not a special Next.js matching rule.

A request contains values, not parameter names. The separate `flg~` prefix
lets one literal matcher select coded paths at any depth. Without it,
protecting a root code would require matching ordinary single-segment pages.
The dynamic segment still occupies a Next.js routing slot: it cannot share
that slot with a different sibling parameter such as `[locale]`.

## From page to manifest

During `next dev` startup and `next build`, `withFlags` runs `precomputedRoutes`.
It scans `app` or `src/app` for page files using the configured extensions.
Private and hidden directories are skipped. The integration has no work to do
if there are no marked pages. Restart development after changing routes,
the registry shape or Proxy configuration; the flags-module watcher is not a
watcher for this manifest.

For `app/variants/[=root]/(shop)/pricing/[=pricing]/page.tsx`:

1. Remove the route group `(shop)`. Retain both code slots in the destination.
2. Remove the code slots for the public lookup key `/variants/pricing`.
3. Check the exported Proxy config, wrapper and item hierarchy.
4. Pass the mapping below to the bundle via Next config `env`. The application
   does not supply this variable. It holds templates only.

```json
{ "/variants/pricing": ["variants", "[=root]", "pricing", "[=pricing]"] }
```

Only pages add public keys. A shared layout does not opt the entire site into
Proxy. The current implementation supports literal public segments and
`[=name]` slots. It rejects ambiguous public keys and other dynamic syntax
inside marked templates. Ordinary routes outside those templates still work.

## Why read source instead of generating Proxy

Applications already own `proxy.ts` and may have authentication, redirects
and unrelated matchers. [Next requires constant matchers](https://nextjs.org/docs/app/api-reference/file-conventions/proxy#matcher).
A runtime helper cannot fix an omitted matcher: it would never run on that
request. The plugin parses the source with Babel. It does not execute the app
or providers to find the registry keys.

- Require each public path and `/:path*/flg~:code/:rest*` as explicit,
  unconditional entries. A string or a literal object containing just
  `source` counts. An entry with `has` or `missing` does not. Extra customer
  entries are allowed. No attempt is made to prove equivalent regex coverage.
- Check a direct `withPrecomputed` call imported from `@flags-sdk/next`.
  The registry must be a visible `definePrecomputed` call. Prefer a named
  export in a relative module, as in [the example](../../../tests/next-16/proxy.ts).
  The parser follows a limited set of local imports, not arbitrary re-exports
  or TypeScript path mappings. Group and item keys must be explicit.
- Call `validateHierarchy` for each template. Reject missing or repeated
  groups and repeated item keys on one path. A parent item is already
  available to a child. Siblings can reuse keys because they are never
  flattened together. The core repeats this check for non-Next consumers.

The plugin rejects static export and disabled Proxy URL normalization.
It also checks [config rewrites](proxy.md). These checks require `withFlags`.
Source analysis does not prove that an arbitrary handler calls `next()` or
that a host routes traffic through the compiled Proxy.

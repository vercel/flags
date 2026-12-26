# How precompute works

[Quickstart](../README.md) · [Proxy](./proxy.md) · [Static generation](./static-generation.md)

## Discovery

Next.js already knows how to generate and cache a separate page for each set of route params. A `[=name]` folder is an ordinary dynamic segment to Next.js. The leading `=` tells the plugin which parameters carry variants. Colocation makes the owner explicit and leaves other flags and routes alone.

At development startup and during builds, `withPrecompute` scans `app/` or `src/app/`. It reads `precompute.ts` or `precompute.js` in each marked folder, validates Proxy coverage and evaluates `variants()`. Next.js may load the config more than once. Keep module initialization and enumeration deterministic, free of request data and safe to repeat.

Turbopack aliases point to generated modules in `node_modules/.cache/@flags-sdk/precompute`. One contains the route templates and variant tables. The other contains dynamic imports for the resolvers. Only the request path invokes resolvers. Restart the dev server after changing routes or variant lists.

## Parent dependencies

Discovery registers each segment after its ancestors. It records their names in route order. The plugin reads the number of declared parameters before bundling: a first parameter on `variants` requests ancestor values for enumeration; a second parameter on the resolver requests them at request time. Use required positional parameters so `Function.length` reflects the dependency.

An independent declaration stores a single list. A dependent declaration walks valid ancestor paths only. For each path it records the indexes of the allowed child values. An identical child value uses the same index under different parents. The lookup key includes **all** ancestor codes because the same immediate parent value can occur under different grandparents.

The static generator looks up that list before applying its filter. Proxy starts independent resolvers concurrently. It validates results in path order and passes the decoded, validated values to dependent resolvers. A result outside its parent's list throws. The page checks the same relation on read, regardless of the order of the keys in `params`.

## Types

Next.js generates the global `PageProps` and `LayoutProps` types. The plugin adds `precompute-env.d.ts` at the app project root. It connects each segment name to its `variants()` return type through TypeScript module augmentation. Include that file in `tsconfig.json` if you use a narrow `include` list.

`Parent<'pricing'>` intersects the ancestor types from the generated `PrecomputeParents` mapping. It excludes the current segment so its own `variants(parent)` return type can be inferred without a circular reference. Arbitrary branch conditions in a declaration are checked at runtime.

Passing `params` to `precomputed` tells TypeScript which groups are in scope. The returned type intersects those groups and keeps the union of variants inside each group. Use the full file route in Next.js types, including the marked segments. The reader accepts a params object or its promise.

## Code identity

The table stores each variant in canonical JSON form. Proxy looks up the resolver result by value. A code consists of a format prefix and a base-36 index into the full table. A large object does not create a long URL. Sorting keys makes property order irrelevant, and duplicate entries fail the build.

The page reads the same table. An invalid code causes `notFound()`. The [build filter](./static-generation.md) always retains the original indexes. The index is local to a build, so deploy Proxy, pages and the variant cache together. Do not persist codes or use them as public links.

## Scope

- Use the Next.js 16 App Router, Turbopack and normalized Proxy URLs. Static export has no request-time selection step.
- Use literal path components (letters, digits, underscores and hyphens), route groups and `[=name]` segments on precomputed pages. Ordinary dynamic params, catch-all paths and parallel routes on those pages are outside this design.
- The plugin multiplies independent counts and sums dependent lists over valid parent paths. It checks the limit before build filters and stops as soon as a segment exceeds it. To set a lower budget, use `withPrecompute(nextConfig, { maxVariants: 64 })`. The default is 4,096. Each table is still materialized in full.
- Configure `withPrecompute(nextConfig, { dir })` with the absolute Next.js project directory if it differs from the working directory. The plugin writes its generated files there.

# Codes and caching

[Architecture index](README.md) · [Codec and registry](../src/index.ts) · [Option lookup](../src/item.ts) · [Codec tests](../src/index.test.ts)

## Why two APIs exist

The [existing serializer](../../flags/src/lib/serialization.ts) signs a payload
and can carry unlisted JSON. Signing does not encrypt that payload or tie a
code to the visitor who received it. Build and runtime must agree on the
[signing key](../../flags/src/lib/precompute-secret.ts). This complicates
prebuilt deployments, remote build caches and hosts without platform keys.

The new package uses public indexes and puts selection in
[Proxy](proxy.md). It needs none of `FLAGS_SECRET`, `FLAGS_PRECOMPUTE_SECRET`,
`VERCEL_DEPLOYMENT_KEY` or `VERCEL_PROJECT_KEY`. This does not remove a flag
provider's credentials or change override handling. Never switch a signed
reader to unsigned decoding because a key is missing. The app opts in by
declaring a registry and marked routes. Both APIs run in the
[same fixture](../../../tests/next-16/proxy.ts).

## Version 1

`flg~1~1-0` has three parts: reserved prefix `flg~`, version `1~` and two
zero-based option indexes. Each index is lowercase base 36. Hyphens separate
indexes. A group with one item uses no separator. The group name comes from
the parameter, such as `=pricing`. The code contains no group name, schema,
visitor ID or signature.

Use this example to check changes: for `[monthly, yearly]` with options
`[false, true]` each, `1-0` means monthly only. With the same indexes in
`[banner, theme]` it means banner on, light theme. The declaration order
used by `Object.entries` and the option order, not the solver's search order,
determine the bytes.

- Preparation rejects empty groups and empty or duplicate option lists.
  Object keys are sorted for JSON comparison. Array order matters. Use
  finite JSON values. Unlisted resolutions fail instead of copying request
  data into the URL or creating unbounded variants.
- Decoding checks the exact version, arity, safe integer range and canonical
  spelling of each index. For example, `01` is invalid even though it parses
  as one. The registry then checks the [active rules](constraint-solver.md).
- The version identifies the format, not the application's schema. Reordering
  options can silently change an existing code's meaning. Keep build and
  runtime definitions together. Invalidate stale output when changing them.
  A future format change must coordinate build, Proxy, readers and caches.
  Keep the reserved prefix stable so the matcher covers old versions too.

## Where caching is safe

A shared cache keyed only by `/variants/pricing` cannot distinguish two
assignments. The wrapper sets `Cache-Control: private, no-store` on its rewrite
response and on denials. Static variant files can still exist behind Proxy.
A cache in front must send matched requests through Proxy before reusing output.
Do not treat a response header as proof of the host's cache order.

In local Next.js 16.4.6 tests a plain static rewrite advertised shared caching.
The explicit header changed the public response without removing the static
files. [Vercel documents middleware before cache lookup](https://vercel.com/docs/routing-middleware).

The same distinction applies to ISR. In the [filtered quickstart](../docs/nextjs.md#limit-build-work)
on Next.js 16.4.6 with `next start`, only the US page existed at build time.
Requests to `/pricing` with `x-market` set to US, DE, DE, US returned
`x-nextjs-cache` values of `HIT`, `MISS`, `HIT`, `HIT` respectively. Each
response had the correct price and `Cache-Control: private, no-store`.

Live CDN behavior, including a warm cache across visitors, remains unverified.
See [verification](verification.md). Keep access checks for protected data and
server actions independent of this public routing mechanism.

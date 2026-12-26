# Verifying precompute changes

[Architecture index](README.md) · [Fixture](../../../tests/next-16/variants.ts) · [Browser tests](../../../tests/next-16/app/variants/page.spec.tsx)

Use a supported Node version and the pnpm version in the
[root package](../../../package.json). Install workspace dependencies first.
Read the [fixture instructions](../../../tests/next-16/AGENTS.md) before
changing Next.js code. The local reference build used Node 24 and Next.js
16.4.6. Check the installed version before relying on framework details.

## Choose checks by change

| Change | Evidence to check |
| --- | --- |
| Callable items, flags or codes | [Core tests](../src/index.test.ts): type errors for missing inputs, distinct contexts, option lookup and round trips |
| Constraints or generation | [Solver tests](../src/constraints.test.ts): nested vs joint results, fixed parents, impossible children, pruning and runtime conflicts |
| Build checks | [Route tests](../src/next/routes.test.ts): matchers, import bindings, key collisions and rewrite destinations |
| Proxy behavior | [Wrapper test](../src/next/proxy.test.ts): ordering, custom responses, query preservation and single evaluation |
| Framework or transport changes | Production build and Playwright below; unit tests do not establish host cache behavior |

Run from the repository root. The package builds supply the entry points
that the fixture imports. Type checking is separate from Vitest.

```sh
pnpm --filter '@flags-sdk/next...' --filter @flags-sdk/precompute run build
pnpm --filter @flags-sdk/precompute --filter @flags-sdk/next run type-check
pnpm --filter @flags-sdk/precompute --filter @flags-sdk/next run test
pnpm --filter @flags-sdk/precompute --filter @flags-sdk/next run check
```

## Check the package boundary

Build the [quickstart](../README.md) with the packed Precompute package in
a Next.js 16 project that cannot resolve `flags` or `@flags-sdk/next`.
Expect two static pricing pages and a 404 for a direct request to either
internal path. The workspace fixture alone cannot catch an accidental
dependency because it has both Flags packages installed.

## Reproduce the production example

In a test shell from the repository root, override the fixture's local
environment explicitly. Unsetting a variable alone can let Next load it
again from `.env`. The signed examples in the same fixture are separate;
these commands exercise the unsigned variants only.

```sh
cd tests/next-16
export FLAGS_SECRET='' FLAGS_PRECOMPUTE_SECRET=''
export VERCEL_PROJECT_KEY='' VERCEL_DEPLOYMENT_KEY=''
unset VERCEL_OIDC_TOKEN
pnpm exec next build
pnpm exec next start --hostname localhost --port 4016
```

In a second shell from the repository root, with Playwright Chromium installed:

```sh
cd tests/next-16
pnpm exec playwright test --config app/variants --reporter=list
```

This runs the variant tests against the existing server. The repository's
default Playwright configuration starts a development server instead. If
you change the port, set `VARIANTS_TEST_PORT` in the second shell.

Expect four root variants and **eight concrete pricing variants**. The build
summary can collapse paths and include partial fallbacks. On Next.js 16.4.6,
inspect `.next/server/app/variants/flg~*/pricing/flg~*.html` for the concrete
pages. The [solver table](constraint-solver.md) gives the counts per parent.
The browser checks cover navigation, separate billing contexts and direct
HTML and React Server Component requests.

## Findings that affect future work

- Keep the local rewrite on the same origin. In an earlier loopback test,
  Next normalized `127.0.0.1` to `localhost`. The rewrite became a second
  request and the guard returned 404. Use a consistent hostname before
  diagnosing a failed assignment. Do not relax the inbound check.
- A dynamic parameter also accepts unprefixed strings. In a local streaming
  test, `notFound()` rendered the not-found UI after HTTP 200 had started.
  Check the body as well as the status for these cases. This differs from
  the explicit 404 for direct coded paths at Proxy.
- **Open:** decide whether to [follow custom rewrites](proxy.md). Verify
  URL normalization, cold and warm cache behavior across two assignments,
  and client navigation on the target host. Local success is not evidence
  of live CDN behavior.
- The new integration targets marked App Router pages. Existing signed
  Pages Router tests do not establish support for the new API. Treat
  ordinary dynamic segments inside marked paths, locales and base paths as
  separate design and verification work.

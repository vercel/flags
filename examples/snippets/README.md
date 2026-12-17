# Flags SDK snippets for Next.js

This app shows how to use flags in the App Router and Pages Router.
`next.config.ts` uses `withFlags` from `@flags-sdk/next/plugin`.
Import `flag`, `evaluate`, and `precompute` from `flags`.

## Run locally

From the repository root, run these commands.

```sh
pnpm install
pnpm exec turbo run dev --filter=snippets
```

Open [localhost:3000](http://localhost:3000). See [the Pages Router example](lib/pages-router-precomputed/README.md) for precomputed flags.

# Flags SDK for SvelteKit 3

The dashboard evaluates flags dynamically. The marketing pages use precomputed values.

- `vite.config.ts` adds `flags()` from `@flags-sdk/sveltekit/vite`.
- `src/lib/flags.ts` declares flags with `flag` from `flags`.
- `src/hooks.server.ts` uses `createHandle` for the request context and flag discovery.
- `src/env.ts` declares the optional secrets and the Vercel OIDC token.

## Run locally

From the repository root, run these commands.

```sh
pnpm install
pnpm exec turbo run dev --filter=svelte-example
```

Open the URL that Vite prints. To use toolbar overrides, link the app to a Vercel project and run `vercel env pull .env.local` in this directory before you start Vite.

See the [SvelteKit guide](https://flags-sdk.dev/docs/frameworks/sveltekit) for setup instructions.

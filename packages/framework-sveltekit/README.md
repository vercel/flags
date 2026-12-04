# `@flags-sdk/sveltekit`

The SvelteKit integration of the [Flags SDK](https://flags-sdk.dev) v5. It gives `flags` the current request of SvelteKit.

## Setup

```sh
npm install flags @flags-sdk/sveltekit
```

Add the plugin `flags()` after `sveltekit()`:

```ts
// vite.config.ts
import { sveltekit } from '@sveltejs/kit/vite';
import { flags } from '@flags-sdk/sveltekit/vite';
import { defineConfig } from 'vite';

export default defineConfig({ plugins: [sveltekit(), flags()] });
```

`flags()` points the alias `flags/framework` to the binding of SvelteKit, which reads the request with `getRequestEvent()` of `$app/server` (SvelteKit 2.20 or later). Then a flag gets the request in `load` functions, actions, endpoints and hooks:

```ts
// src/lib/flags.ts
import { flag } from 'flags';

export const showBanner = flag<boolean>({
  key: 'show-banner',
  decide: ({ cookies }) => cookies.get('beta')?.value === '1',
});
```

```ts
// src/routes/+page.server.ts
import { showBanner } from '$lib/flags';

export async function load() {
  return { banner: await showBanner() };
}
```

In `reroute` and outside of a request, pass the request, e.g. `precompute(flags, request)`.

## The manifest of the flags

Declare your flags in flags modules, e.g. `src/lib/shop.flags.ts` (see the README of `flags`). `flags()` then makes the manifest of the flags, with no more code:

- In `vite dev`, the manifest is at `/.well-known/flags/manifest.json`.
- `vite build` writes it into `.svelte-kit/output/server/flags-manifest.json`. In production, there is no public endpoint.
- A flags module with two files in one directory, e.g. `shop.flags.ts` and `shop.flags`, fails the build. In `vite dev`, the manifest route shows the error.
- The plugin compiles the flags files (`*.flags`), and writes their declaration files (`shop.flags.d.ts`) when `vite dev` or the server build starts and when a flags file changes. Commit the declaration files, and check them in CI with `npx flags typegen --check` (see the README of `flags`). An error in a flags file fails the build.
- The plugin also imports the source modules (`src/flags/sources/<name>.ts`, or `flags/sources/<name>.ts` in the project), so the manifest lists the sources by name. Two source modules with the same name fail the build.

### The manifest in code

`getManifest()` gives the same manifest to server code, e.g. to a page which shows the flags for debugging:

```ts
// src/routes/debug/flags/+page.server.ts
import { getManifest } from '@flags-sdk/sveltekit/manifest';

export async function load() {
  return { manifest: await getManifest() };
}
```

- It works in `vite dev` and in a build, in server code, e.g. `+page.server.ts` and endpoints. It needs the plugin `flags()`, which gives the list of the modules as the virtual module `virtual:flags-sdk/modules`. In `vite dev`, the list follows the files.
- It imports the modules, and evaluates no flag.
- The manifest describes all flags of the application. Do not show it to each visitor in production: protect the page, e.g. with `verifyAccess` of `flags`, or render it only in development.

## The handle hook

`createHandle` is optional. It gives the request of the hook to the runtime of the SDK (`runtime.onInvoke`), so that a flag does not need `getRequestEvent()`. It puts the values of the flags which a page evaluated into the page, for the Vercel Toolbar, and, with `flags`, serves `/.well-known/vercel/flags` for Flags Explorer:

```ts
// src/hooks.server.ts
import { createHandle } from '@flags-sdk/sveltekit';
import * as flags from '$lib/flags';

export const handle = createHandle({ flags });
```

`createFlagsDiscoveryEndpoint` creates the endpoint as a route instead.

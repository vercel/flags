# @flags-sdk/sveltekit

Install `flags` and `@flags-sdk/sveltekit` in your application.

Add `flags()` to the plugins in `vite.config.ts`.

```ts
import { flags } from '@flags-sdk/sveltekit/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({ plugins: [sveltekit(), flags()] });
```

Import `flag` and the other SDK functions from `flags`. Keep your existing flag declarations and request handling.

The plugin supports SvelteKit 2 and 3. On SvelteKit 3, declare the variables in `src/env.ts`. The SDK reads the secrets at build time and the OIDC token at runtime.

```ts
import { defineEnvVars } from '@sveltejs/kit/env';

const optional = (value: string | undefined) => value;

export const variables = defineEnvVars({
  FLAGS_SECRET: { static: true, schema: optional },
  FLAGS_PRECOMPUTE_SECRET: { static: true, schema: optional },
  VERCEL_OIDC_TOKEN: { schema: optional },
});
```

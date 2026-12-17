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

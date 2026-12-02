import adapter from '@sveltejs/adapter-vercel';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { vercelToolbar } from '@vercel/toolbar/plugins/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    sveltekit({
      // Consult https://svelte.dev/docs/kit/integrations
      // for more information about preprocessors
      preprocess: vitePreprocess(),
      // You can switch out the Vercel adapter with another one, though keep in mind that the precompute
      // approach needs another approach then, as middleware.ts is Vercel concept.
      adapter: adapter(),
      // SvelteKit 3 replaced `$lib` with `#lib`. Keep `$lib`, which the Flags SDK docs use.
      alias: { $lib: 'src/lib' },
      tracing: { server: true },
    }),
    vercelToolbar(),
    tailwindcss(),
  ],
});

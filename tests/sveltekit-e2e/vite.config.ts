import adapter from '@sveltejs/adapter-vercel';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { vercelToolbar } from '@vercel/toolbar/plugins/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    sveltekit({
      // Consult https://svelte.dev/docs/kit/integrations
      // for more information about preprocessors
      preprocess: vitePreprocess(),
      adapter: adapter(),
      // SvelteKit 3 replaced `$lib` with `#lib`. Keep `$lib`, which the Flags SDK docs use.
      alias: { $lib: 'src/lib' },
    }),
    vercelToolbar(),
  ],
});

import { flags } from '@flags-sdk/sveltekit/vite';
import adapter from '@sveltejs/adapter-vercel';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import tailwindcss from '@tailwindcss/vite';
import { vercelToolbar } from '@vercel/toolbar/plugins/vite';
import { defineConfig } from 'vite';

export default defineConfig(({ command }) => ({
  plugins: [
    sveltekit({
      preprocess: vitePreprocess(),
      adapter: adapter(),
      tracing: { server: true },
    }),
    flags(),
    // SvelteKit also loads the Vite config during sync. Only dev needs the toolbar server.
    command === 'serve' && vercelToolbar(),
    tailwindcss(),
  ],
}));

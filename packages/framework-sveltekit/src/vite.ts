import type { Plugin } from 'vite';

/** Keep the request store and the SvelteKit environment in the SSR bundle. */
export function flags(): Plugin {
  return {
    name: '@flags-sdk/sveltekit',
    config() {
      return {
        resolve: {
          alias: [
            {
              find: /^flags\/framework$/,
              replacement: 'flags/bindings/sveltekit',
            },
          ],
        },
        ssr: { noExternal: ['flags'] },
        optimizeDeps: { exclude: ['flags'] },
      };
    },
  };
}

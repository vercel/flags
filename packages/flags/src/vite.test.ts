import { join } from 'node:path';
import { createServer } from 'vite';
import { expect, it } from 'vitest';
import { flags } from './vite';

it('loads a flags file with a source under the Vite root', async () => {
  const server = await createServer({
    root: join(import.meta.dirname, '__fixtures__'),
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    resolve: {
      alias: [
        { find: /^flags$/, replacement: join(import.meta.dirname, 'index.ts') },
      ],
    },
    plugins: [flags()],
  });
  try {
    const { showBanner } = await server.ssrLoadModule('/vite.flags?test');
    expect(showBanner.key).toBe('show-banner');
    expect(showBanner.defaultValue).toBe(false);
  } finally {
    await server.close();
  }
});

it('leaves other modules alone', () => {
  const plugin = flags();
  expect(plugin.transform('', '/app.ts?file=x.flags')).toBeNull();
  expect(plugin.transform('', '\0virtual.flags')).toBeNull();
});

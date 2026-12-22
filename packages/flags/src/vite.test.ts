import { join } from 'node:path';
import { createServer } from 'vite';
import { expect, it } from 'vitest';
import { flags } from './vite';

it('isolates browser stubs from server declarations in the same Vite server', async () => {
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
    const client = await server.transformRequest('/vite.flags?test');
    expect(client?.code).toContain('show-banner');
    expect(client?.code).not.toMatch(/defaultValue|flags\/sources|\bimport\s/);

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

it('emits only a browser stub when the SSR option is absent', () => {
  const plugin = flags();
  const root = join(import.meta.dirname, '__fixtures__');
  plugin.configResolved({ root });
  const result = plugin.transform(
    'source plain\nflag title { key: "title", type: "string", defaultValue: "private title" }',
    join(root, 'title.flags'),
  );
  expect(result?.code).toContain('stub("title")');
  expect(result?.code).not.toMatch(/private title|defaultValue|\bimport\b/);
});

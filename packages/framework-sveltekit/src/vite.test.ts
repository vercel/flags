import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import type { ViteDevServer } from 'vite';
import { describe, expect, it, vi } from 'vitest';
import { flags } from './vite';

type Hook = (this: unknown, ...args: unknown[]) => unknown;

function hook(plugin: ReturnType<typeof flags>, name: string): Hook {
  const value = (plugin as unknown as Record<string, unknown>)[name];
  return (
    typeof value === 'function' ? value : (value as { handler: Hook }).handler
  ) as Hook;
}

function project(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'flags-sveltekit-'));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return dir;
}

describe('flags()', () => {
  it('points flags/framework to the binding of SvelteKit, and bundles the SDK', () => {
    const plugin = flags();
    const config = hook(plugin, 'config')();

    expect(config).toEqual({
      resolve: {
        alias: [
          {
            find: /^flags\/framework$/,
            // The absolute path of the binding next to the plugin
            replacement: expect.stringMatching(/[\\/]binding\.js$/),
          },
          // The list of the modules for getManifest of flags/manifest
          {
            find: /^flags\/modules$/,
            replacement: 'virtual:flags-sdk/modules',
          },
        ],
      },
      // The alias only applies to bundled code
      ssr: { noExternal: ['flags', '@flags-sdk/sveltekit'] },
      optimizeDeps: { exclude: ['flags', '@flags-sdk/sveltekit'] },
    });
  });

  it('compiles a flags file, and writes its declaration file', () => {
    const root = project({
      'src/flags/sources/shop.ts':
        'export const provider = { metadata: { name: "test" }, resolveBooleanEvaluation: () => ({ value: true }) };',
      'src/lib/shop.flags': 'source shop\n\nflag banner\n',
    });
    const plugin = flags();
    hook(plugin, 'configResolved')({ root, command: 'serve' });
    const addWatchFile = vi.fn();
    const fileName = join(root, 'src/lib/shop.flags');

    const result = hook(plugin, 'transform').call(
      { addWatchFile, warn: vi.fn() },
      readFileSync(fileName, 'utf8'),
      `${fileName}?v=1`,
      { ssr: true },
    ) as { code: string };

    expect(result.code).toContain(
      'import * as source_0 from "../flags/sources/shop.ts";',
    );
    expect(addWatchFile).toHaveBeenCalledWith(
      join(root, 'src/flags/sources/shop.ts'),
    );
    expect(existsSync(`${fileName}.d.ts`)).toBe(true);
    // Other modules stay as they are
    expect(
      hook(plugin, 'transform').call({}, 'export {};', join(root, 'a.ts')),
    ).toBeNull();
  });

  it('compiles a flags file into stubs without imports for the browser', () => {
    const root = project({
      'src/flags/sources/shop.ts':
        'export const provider = { metadata: { name: "test" }, resolveBooleanEvaluation: () => ({ value: true }) };',
      'src/lib/shop.flags': 'source shop\n\nflag banner\n',
    });
    const plugin = flags();
    hook(plugin, 'configResolved')({ root, command: 'serve' });
    const fileName = join(root, 'src/lib/shop.flags');

    const result = hook(plugin, 'transform').call(
      { addWatchFile: vi.fn(), warn: vi.fn() },
      readFileSync(fileName, 'utf8'),
      fileName,
    ) as { code: string };

    expect(result.code).not.toContain('import');
    expect(result.code).toContain(
      'export const banner = /* @__PURE__ */ stub({ key: "banner", type: "boolean" });',
    );
  });

  it('writes the declaration files of the flags files in the server build', () => {
    const root = project({
      'src/flags/sources/shop.ts':
        'export const provider = { metadata: { name: "test" }, resolveBooleanEvaluation: () => ({ value: true }) };',
      'src/lib/shop.flags': 'source shop\n\nflag banner\n',
    });
    const plugin = flags();
    hook(plugin, 'configResolved')({ root, command: 'build' });

    hook(plugin, 'buildStart').call({
      emitFile: vi.fn(() => 'reference'),
      environment: { config: { consumer: 'server' } },
    });

    expect(existsSync(join(root, 'src/lib/shop.flags.d.ts'))).toBe(true);
  });

  it('gives the virtual module with an import of each module', () => {
    const root = project({
      'src/lib/shop.flags.ts': 'export {};',
      'src/flags/sources/shop.ts': 'export {};',
      'src/routes/+page.ts': 'export {};',
    });
    const plugin = flags();
    hook(plugin, 'configResolved')({ root, command: 'build' });

    expect(hook(plugin, 'resolveId')('virtual:flags-sdk/modules')).toBe(
      '\0virtual:flags-sdk/modules',
    );
    expect(hook(plugin, 'resolveId')('./other')).toBeNull();
    const code = hook(plugin, 'load').call(
      { error: vi.fn() },
      '\0virtual:flags-sdk/modules',
    ) as string;

    const path = (id: string) => join(root, id).split(sep).join('/');
    expect(code).toBe(
      `export const provided = true;\nexport const modules = [{ id: "src/flags/sources/shop.ts", load: () => import(${JSON.stringify(path('src/flags/sources/shop.ts'))}) }, { id: "src/lib/shop.flags.ts", load: () => import(${JSON.stringify(path('src/lib/shop.flags.ts'))}) }];\n`,
    );
    expect(hook(plugin, 'load').call({}, '/app/a.ts')).toBeNull();
  });

  it('emits a chunk for each flags module in the server build', () => {
    const root = project({
      'src/lib/shop.flags.ts': 'export {};',
      'src/routes/+page.ts': 'export {};',
    });
    const plugin = flags();
    hook(plugin, 'configResolved')({ root, command: 'build' });
    const emitFile = vi.fn(() => 'reference');

    hook(plugin, 'buildStart').call({
      emitFile,
      environment: { config: { consumer: 'server' } },
    });
    hook(plugin, 'buildStart').call({
      emitFile,
      environment: { config: { consumer: 'client' } },
    });

    expect(emitFile).toHaveBeenCalledTimes(1);
    expect(emitFile).toHaveBeenCalledWith({
      type: 'chunk',
      id: join(root, 'src/lib/shop.flags.ts'),
      name: expect.stringMatching(/^flags-[0-9a-f]{8}$/),
      preserveSignature: 'strict',
    });
  });

  it('fails the server build for a flags module with two formats', () => {
    const root = project({
      'src/lib/shop.flags.ts': '',
      'src/lib/shop.flags': '',
    });
    const plugin = flags();
    hook(plugin, 'configResolved')({ root, command: 'build' });
    const error = vi.fn((message: string) => {
      throw new Error(message);
    });

    expect(() =>
      hook(plugin, 'buildStart').call({
        emitFile: vi.fn(),
        error,
        environment: { config: { consumer: 'server' } },
      }),
    ).toThrow('are the same flags module "./shop.flags"');
    expect(error).toHaveBeenCalledOnce();
  });

  it('serves the manifest in the dev server', async () => {
    const root = project({ 'src/lib/shop.flags.ts': 'export {};' });
    const plugin = flags();
    hook(plugin, 'configResolved')({ root, command: 'serve' });
    let middleware: Hook = () => undefined;
    const handlers = new Map<string, (path: string) => void>();
    const server = {
      middlewares: { use: (fn: Hook) => (middleware = fn) },
      watcher: {
        on: (event: string, handler: (path: string) => void) =>
          handlers.set(event, handler),
      },
      environments: {
        ssr: {
          runner: {
            import: async () => ({
              banner: { key: 'banner', defaultValue: 'Welcome' },
            }),
          },
        },
      },
    } as unknown as ViteDevServer;
    hook(plugin, 'configureServer')(server);
    const headers: Record<string, string> = {};
    let body = '';
    const next = vi.fn();

    await middleware(
      { url: '/.well-known/flags/manifest.json?x=1' },
      {
        setHeader: (name: string, value: string) => (headers[name] = value),
        end: (text: string) => (body = text),
      },
      next,
    );

    expect(next).not.toHaveBeenCalled();
    expect(headers['cache-control']).toBe('no-store');
    expect(JSON.parse(body).definitions).toEqual({
      banner: {
        type: 'string',
        defaultValue: 'Welcome',
        declaredInCode: true,
        declarations: [{ module: 'src/lib/shop.flags.ts', export: 'banner' }],
      },
    });

    await middleware({ url: '/' }, {}, next);
    expect(next).toHaveBeenCalledWith();

    // A new flags module, which the watcher of Vite reports
    writeFileSync(join(root, 'src/lib/more.flags.ts'), '');
    handlers.get('add')?.(join(root, 'src/lib/more.flags.ts'));
    await middleware(
      { url: '/.well-known/flags/manifest.json' },
      { setHeader: () => {}, end: (text: string) => (body = text) },
      next,
    );
    expect(JSON.parse(body).definitions.banner.declarations).toEqual([
      { module: 'src/lib/more.flags.ts', export: 'banner' },
      { module: 'src/lib/shop.flags.ts', export: 'banner' },
    ]);

    // The same module in a second format is the error of the route
    writeFileSync(join(root, 'src/lib/more.flags'), '');
    handlers.get('add')?.(join(root, 'src/lib/more.flags'));
    await middleware({ url: '/.well-known/flags/manifest.json' }, {}, next);
    expect(next).toHaveBeenLastCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          'src/lib/more.flags and src/lib/more.flags.ts are the same flags module',
        ),
      }),
    );
  });
});

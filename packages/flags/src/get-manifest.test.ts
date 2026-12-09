import { afterEach, describe, expect, it, vi } from 'vitest';
import { codeSource } from './__fixtures__/provider';

const list = vi.hoisted(() => ({
  provided: false,
  modules: [] as { id: string; load(): Promise<Record<string, unknown>> }[],
}));

// As the build plugin of a framework replaces flags/modules
vi.mock('flags/modules', () => ({
  get provided() {
    return list.provided;
  },
  get modules() {
    return list.modules;
  },
}));

afterEach(() => {
  list.provided = false;
  list.modules = [];
});

describe('getManifest of flags/manifest', () => {
  it('throws without the build plugin of a framework', async () => {
    const { getManifest } = await import('./manifest');

    await expect(getManifest()).rejects.toThrow(
      'flags: getManifest() needs the build plugin of a framework, which gives the modules of the application: withFlags of @flags-sdk/next/plugin, or flags() of @flags-sdk/sveltekit/vite.',
    );
  });

  it('creates the manifest from the modules of the plugin', async () => {
    const { flag } = await import('./flag');
    const { getManifest } = await import('./manifest');
    const banner = flag<boolean>({
      source: codeSource,
      key: 'banner',
      description: 'Shows the banner',
      decide: () => true,
    });
    list.provided = true;
    list.modules = [{ id: 'shop.flags.ts', load: async () => ({ banner }) }];

    await expect(getManifest()).resolves.toEqual({
      version: 1,
      sources: {},
      definitions: {
        banner: {
          description: 'Shows the banner',
          declaredInCode: true,
          declarations: [{ module: 'shop.flags.ts', export: 'banner' }],
        },
      },
    });
  });

  it('has an empty manifest for a plugin without modules', async () => {
    const { getManifest } = await import('./manifest');
    list.provided = true;

    await expect(getManifest()).resolves.toEqual({
      version: 1,
      sources: {},
      definitions: {},
    });
  });
});

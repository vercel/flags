import { getManifest } from 'flags/manifest';
import { describe, expect, it } from 'vitest';

describe('getManifest of flags/manifest with flags()', () => {
  it('creates the manifest from the modules of the virtual module of the plugin', async () => {
    await expect(getManifest()).resolves.toEqual({
      version: 1,
      sources: {},
      definitions: {
        banner: {
          description: 'Shows the banner',
          declaredInCode: true,
          declarations: [{ module: 'src/lib/shop.flags.ts', export: 'banner' }],
        },
      },
    });
  });
});

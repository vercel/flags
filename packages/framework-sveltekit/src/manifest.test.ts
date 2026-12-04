import { describe, expect, it } from 'vitest';
import { getManifest } from './manifest';

describe('getManifest of @flags-sdk/sveltekit/manifest', () => {
  it('creates the manifest from the modules of the virtual module of flags()', async () => {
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

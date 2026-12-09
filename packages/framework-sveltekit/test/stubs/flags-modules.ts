// The virtual module of flags() for the tests of getManifest
import { flag } from 'flags';
import { codeSource } from '../code-source';

export const provided = true;

export const modules = [
  {
    id: 'src/lib/shop.flags.ts',
    load: async () => ({
      banner: flag<boolean>({
        source: codeSource,
        key: 'banner',
        description: 'Shows the banner',
        decide: () => true,
      }),
    }),
  },
];

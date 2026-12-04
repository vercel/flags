import { getManifest } from '@flags-sdk/sveltekit/manifest';
import type { PageServerLoad } from './$types';

// A page which shows the manifest of the flags, e.g. for debugging
export const load: PageServerLoad = async () => {
  const manifest = await getManifest();
  return {
    flags: Object.entries(manifest.definitions).map(([key, definition]) => ({
      key,
      type: definition.type ?? 'unknown',
      source: definition.source ?? null,
    })),
  };
};

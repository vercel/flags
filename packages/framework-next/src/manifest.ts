/**
 * The route of the manifest of flags for Next.js, e.g. for Flags Explorer:
 *
 * ```ts
 * // app/.well-known/flags/manifest.json/route.ts
 * export { GET } from '@flags-sdk/next/manifest';
 * ```
 *
 * In development, it returns the manifest. In production, it returns 404:
 * the manifest is a file of the build (`flags-manifest.json` in `distDir`),
 * not a public endpoint.
 *
 * For the manifest in code, use `getManifest` of `flags/manifest`.
 */

import { type FlagsManifest, getManifest } from 'flags/manifest';

export type { FlagsManifest } from 'flags/manifest';

/**
 * @deprecated Use `getManifest` of `flags/manifest`.
 */
export const loadManifest: () => Promise<FlagsManifest> = getManifest;

/**
 * @deprecated Use `getManifest` of `flags/manifest`.
 */
const getManifestOfNext: () => Promise<FlagsManifest> = getManifest;
export { getManifestOfNext as getManifest };

export async function GET(): Promise<Response> {
  // The build of withFlags sets it, to write the manifest into the build
  const forBuild = process.env.__FLAGS_WRITE_MANIFEST === '1';
  if (process.env.NODE_ENV === 'production' && !forBuild) {
    return new Response(null, { status: 404 });
  }
  return Response.json(await getManifest(), {
    headers: { 'cache-control': 'no-store' },
  });
}

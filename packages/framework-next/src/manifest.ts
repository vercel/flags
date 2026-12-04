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
 */

import { createManifest, type FlagsManifest } from 'flags/manifest';

export type { FlagsManifest } from 'flags/manifest';

interface FlagsModuleImport {
  readonly id: string;
  load(): Promise<Record<string, unknown>>;
}

// The loader of withFlags replaces the list with an import of each flags
// module. Without withFlags, the list is empty.
const modules: readonly FlagsModuleImport[] = /* flags:flags-modules */ [];

/**
 * The manifest of the flags of the application, e.g. for a page which shows
 * the flags in development. It imports the flags modules, the flags files
 * and the source modules which `withFlags` found, and creates the manifest
 * from their exports. It evaluates no flag.
 *
 * - It works in `next dev` and in a build, in server code: a Server
 *   Component, a Route Handler or a Server Action.
 * - It needs `withFlags` in `next.config.ts`. Without it, the manifest has
 *   no flags.
 * - The manifest describes all flags of the application. Do not show it to
 *   each visitor in production: protect the page, e.g. with `verifyAccess`
 *   of `flags`, or render it only in development.
 *
 * @example
 * ```tsx
 * // app/debug/flags/page.tsx
 * import { getManifest } from '@flags-sdk/next/manifest';
 *
 * export default async function Page() {
 *   const manifest = await getManifest();
 *   return <pre>{JSON.stringify(manifest, null, 2)}</pre>;
 * }
 * ```
 */
export async function getManifest(): Promise<FlagsManifest> {
  return createManifest(
    await Promise.all(
      modules.map(async (module) => ({
        id: module.id,
        exports: { ...(await module.load()) },
      })),
    ),
  );
}

/**
 * @deprecated Use `getManifest`.
 */
export const loadManifest: () => Promise<FlagsManifest> = getManifest;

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

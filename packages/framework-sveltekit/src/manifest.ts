/**
 * The manifest of the flags for code of the application, e.g. for a page
 * which shows the flags in development:
 *
 * ```ts
 * // src/routes/debug/flags/+page.server.ts
 * import { getManifest } from '@flags-sdk/sveltekit/manifest';
 *
 * export async function load() {
 *   return { manifest: await getManifest() };
 * }
 * ```
 */

import modules from 'virtual:flags-sdk/modules';
import { createManifest, type FlagsManifest } from 'flags/manifest';

export type { FlagsManifest } from 'flags/manifest';

/**
 * The manifest of the flags of the application. It imports the flags
 * modules, the flags files and the source modules which the plugin
 * `flags()` found, and creates the manifest from their exports. It
 * evaluates no flag.
 *
 * - It works in `vite dev` and in a build, in server code, e.g. a `load`
 *   function of `+page.server.ts` or an endpoint.
 * - It needs the plugin `flags()` of `@flags-sdk/sveltekit/vite`, which
 *   gives the list of the modules.
 * - The manifest describes all flags of the application. Do not show it to
 *   each visitor in production: protect the page, e.g. with `verifyAccess`
 *   of `flags`, or render it only in development.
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

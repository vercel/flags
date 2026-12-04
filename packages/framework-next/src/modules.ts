/**
 * The module behind the alias `flags/modules` in an application with
 * `withFlags`: the modules of the application for `getManifest` of
 * `flags/manifest`, and for the manifest route.
 *
 * The loader of `withFlags` (`@flags-sdk/next/manifest-loader`) replaces the
 * list with an import of each flags module, flags file and source module.
 */
import type { FlagsModuleImport } from 'flags/manifest';

export const provided = true;

// Without the loader of withFlags, the list is empty
export const modules: readonly FlagsModuleImport[] =
  /* flags:flags-modules */ [];

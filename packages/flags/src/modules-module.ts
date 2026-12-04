/**
 * The subpath `flags/modules`: the modules of the application for its
 * manifest (the flags modules, the flags files and the source modules). The
 * build plugin of a framework replaces this module with a bundler alias, as
 * it does for `flags/framework`, e.g. `withFlags` of `@flags-sdk/next/plugin`
 * with `@flags-sdk/next/modules`.
 *
 * Without a plugin, there is no list, and `getManifest` of `flags/manifest`
 * throws.
 */

/**
 * A module of the application, which the manifest imports.
 */
export interface FlagsModuleImport {
  /** The path of the module, relative to the project, e.g. `shop.flags` */
  readonly id: string;
  /** Imports the module, and gives its exports */
  load(): Promise<Record<string, unknown>>;
}

/**
 * Whether a build plugin provides the list. A module of a plugin exports
 * `true`.
 */
export const provided: boolean = false;

export const modules: readonly FlagsModuleImport[] = [];

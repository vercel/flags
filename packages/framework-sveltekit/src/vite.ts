import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createManifest } from 'flags/manifest';
import {
  compileFlagsFile,
  createFlagsModulesIndex,
  describeConflicts,
  FlagsModuleConflictError,
  type FlagsModulesIndex,
  findFlagsModules,
  formatDiagnostic,
  MANIFEST_FILE,
  removeFlagsFileDeclaration,
  writeFlagsFileDeclaration,
  writeFlagsFilesDeclarations,
  writeManifestFromBuild,
} from 'flags/tooling';
import type { Plugin, ViteDevServer } from 'vite';

/**
 * The module behind the alias `flags/framework`: the binding of SvelteKit,
 * next to this module. It is an absolute path, because Vite resolves the
 * target of an alias from the importer, `flags`, which does not depend on
 * this package.
 */
const BINDING = fileURLToPath(new URL('./binding.js', import.meta.url));

/**
 * The packages which Vite must bundle into the server code: the alias only
 * applies to bundled code, and the binding imports `$app/server` and `$env`
 * of SvelteKit, which only exist in the bundle.
 */
const BUNDLED = ['flags', '@flags-sdk/sveltekit'];

/**
 * The path of the manifest in development.
 */
export const MANIFEST_PATH = '/.well-known/flags/manifest.json';

/**
 * The virtual module with the list of the flags modules, the flags files and
 * the source modules. The alias `flags/modules` points to it, so that
 * `getManifest` of `flags/manifest` gets the modules of the application.
 */
export const MODULES_ID = 'virtual:flags-sdk/modules';
const RESOLVED_MODULES_ID = `\0${MODULES_ID}`;

/**
 * The code of the virtual module: an import of each module, by its id.
 *
 * @internal
 */
export function modulesModule(root: string, ids: readonly string[]): string {
  const entries = ids.map((id) => {
    const path = join(root, id).split(sep).join('/');
    return `{ id: ${JSON.stringify(id)}, load: () => import(${JSON.stringify(path)}) }`;
  });
  return `export const provided = true;\nexport const modules = [${entries.join(', ')}];\n`;
}

interface EnvironmentContext {
  readonly environment?: { readonly config?: { readonly consumer?: string } };
}

function isServer(context: EnvironmentContext): boolean {
  return context.environment?.config?.consumer === 'server';
}

/** The path of a module id of Vite, without its query */
function fileOf(id: string): string {
  return id.split('?')[0] as string;
}

/**
 * Writes the declaration file of a changed flags file, e.g. after a save
 * in the dev server, also if no module imports the file yet.
 */
function updateDeclaration(root: string, path: string): void {
  if (!path.endsWith('.flags')) {
    return;
  }
  for (const error of writeFlagsFilesDeclarations(root, [
    relative(root, path),
  ])) {
    console.error(error.message);
  }
}

/**
 * The flags modules, or none if the project has conflicts: the manifest
 * route shows the conflicts.
 */
function findFlagsModulesOrNone(root: string): string[] {
  try {
    return findFlagsModules(root);
  } catch (error) {
    if (error instanceof FlagsModuleConflictError) {
      return [];
    }
    throw error;
  }
}

/**
 * Imports a server module in the dev server, through the SSR environment of
 * Vite, so that the aliases of SvelteKit and of this plugin apply.
 */
function importForServer(
  server: ViteDevServer,
  file: string,
): Promise<Record<string, unknown>> {
  const runner = (
    server.environments?.ssr as
      | { runner?: { import(url: string): Promise<unknown> } }
      | undefined
  )?.runner;
  if (runner) {
    return runner.import(file) as Promise<Record<string, unknown>>;
  }
  return server.ssrLoadModule(file);
}

/**
 * Connects the Flags SDK to SvelteKit:
 *
 * - It points the alias `flags/framework` to the binding of SvelteKit, so
 *   that a flag gets the current request from `getRequestEvent()` of
 *   `$app/server`.
 * - It compiles the flags files (`*.flags`) into modules, and writes their
 *   declaration files (`shop.flags.d.ts`) for TypeScript.
 * - The manifest of the flags in the flags modules (`*.flags.ts`,
 *   `*.flags.js`, …), with the sources of the source modules
 *   (`flags/sources/<name>.ts`), e.g. for Flags Explorer: in development at
 *   `/.well-known/flags/manifest.json`, and after a build as
 *   `flags-manifest.json` in the directory of the server output.
 *
 * @example
 * ```ts
 * // vite.config.ts
 * import { sveltekit } from '@sveltejs/kit/vite';
 * import { flags } from '@flags-sdk/sveltekit/vite';
 * import { defineConfig } from 'vite';
 *
 * export default defineConfig({ plugins: [sveltekit(), flags()] });
 * ```
 */
export function flags({
  declarations = true,
}: {
  declarations?: boolean;
} = {}): Plugin {
  let root = process.cwd();
  let isBuild = false;
  // The emitted chunk of each flags module, by its id
  const chunks = new Map<string, string>();
  // In the dev server: the list of the modules, which follows the watcher
  let devModules: (() => string[]) | undefined;

  return {
    name: 'flags-sdk-sveltekit',
    config() {
      return {
        resolve: {
          alias: [
            { find: /^flags\/framework$/, replacement: BINDING },
            // flags/manifest imports flags/modules, so that getManifest gets
            // the modules of the application
            { find: /^flags\/modules$/, replacement: MODULES_ID },
          ],
        },
        ssr: { noExternal: BUNDLED },
        optimizeDeps: { exclude: BUNDLED },
      };
    },
    configResolved(config) {
      root = config.root;
      isBuild = config.command === 'build';
    },
    resolveId(id) {
      return id === MODULES_ID ? RESOLVED_MODULES_ID : null;
    },
    load(id) {
      if (id !== RESOLVED_MODULES_ID) {
        return null;
      }
      let ids: string[];
      try {
        ids = devModules ? devModules() : findFlagsModules(root);
      } catch (error) {
        if (error instanceof FlagsModuleConflictError) {
          this.error(error.message);
        }
        throw error;
      }
      return modulesModule(root, ids);
    },
    transform(code, id, options) {
      const fileName = fileOf(id);
      if (!fileName.endsWith('.flags')) {
        return null;
      }
      // In the browser, each flag is a stub with its data, without the
      // sources and the SDK
      const result = compileFlagsFile(code, {
        emit: declarations ? ['code', 'declarations'] : ['code'],
        fileName,
        projectDir: root,
        target: options?.ssr ? 'server' : 'browser',
      });
      for (const source of result.sources) {
        this.addWatchFile(source);
      }
      for (const warning of result.warnings) {
        this.warn(formatDiagnostic(relative(root, fileName), code, warning));
      }
      if (result.declaration !== undefined) {
        writeFlagsFileDeclaration(fileName, result.declaration);
      }
      return { code: result.code, map: null };
    },
    buildStart() {
      chunks.clear();
      if (!isBuild || !isServer(this)) {
        return;
      }
      // A flags module with two formats, e.g. shop.flags.ts and shop.flags,
      // fails the build
      let modules: string[];
      try {
        modules = findFlagsModules(root);
      } catch (error) {
        if (error instanceof FlagsModuleConflictError) {
          this.error(error.message);
        }
        throw error;
      }
      // The declaration files of the flags files, e.g. for svelte-check
      const errors = declarations
        ? writeFlagsFilesDeclarations(root, modules)
        : [];
      if (errors.length > 0) {
        this.error(errors.map((error) => error.message).join('\n\n'));
      }
      // Each module becomes its own chunk with all its exports, so that the
      // manifest can import it after the build
      for (const id of modules) {
        const hash = createHash('sha256').update(id).digest('hex').slice(0, 8);
        chunks.set(
          id,
          this.emitFile({
            type: 'chunk',
            id: join(root, id),
            name: `flags-${hash}`,
            preserveSignature: 'strict',
          }),
        );
      }
    },
    async writeBundle(output) {
      if (chunks.size === 0 || !output.dir) {
        return;
      }
      const dir = output.dir;
      const file = join(dir, MANIFEST_FILE);
      rmSync(file, { force: true });
      await writeManifestFromBuild({
        projectDir: root,
        modules: [...chunks].map(([id, reference]) => ({
          id,
          file: resolve(dir, this.getFileName(reference)),
        })),
        output: file,
      });
    },
    // Before the middleware of SvelteKit, which answers each path
    configureServer: {
      order: 'pre',
      handler(server) {
        // The flags modules: one scan, then only the files which the watcher
        // of Vite reports. It does not watch node_modules.
        let index: FlagsModulesIndex | undefined;
        if (declarations) {
          // The types of the flags files, when the server starts and after
          // each change of a flags file
          for (const error of writeFlagsFilesDeclarations(
            root,
            findFlagsModulesOrNone(root),
          )) {
            console.error(error.message);
          }
          server.watcher?.on('add', (path: string) => {
            updateDeclaration(root, path);
          });
          server.watcher?.on('change', (path: string) => {
            updateDeclaration(root, path);
          });
          server.watcher?.on('unlink', (path: string) => {
            if (path.endsWith('.flags')) {
              removeFlagsFileDeclaration(path);
            }
          });
        }
        // The virtual module with the list must load again when it changes
        const invalidateModules = () => {
          const graph =
            server.environments?.ssr?.moduleGraph ?? server.moduleGraph;
          const module = graph?.getModuleById(RESOLVED_MODULES_ID);
          if (module) {
            graph.invalidateModule(module as never);
          }
        };
        const modulesOf = () => {
          if (!index) {
            const created = createFlagsModulesIndex(root);
            for (const event of [
              'add',
              'change',
              'unlink',
              'addDir',
              'unlinkDir',
            ]) {
              server.watcher?.on(event, (path: string) => {
                if (created.update(path)) {
                  invalidateModules();
                }
              });
            }
            index = created;
          }
          const conflicts = index.conflicts();
          if (conflicts.length > 0) {
            throw new Error(describeConflicts(conflicts));
          }
          return index.modules();
        };
        devModules = modulesOf;
        server.middlewares.use(async (request, response, next) => {
          if (request.url?.split('?')[0] !== MANIFEST_PATH) {
            next();
            return;
          }
          try {
            const modules = await Promise.all(
              modulesOf().map(async (id) => ({
                id,
                exports: { ...(await importForServer(server, join(root, id))) },
              })),
            );
            response.setHeader('content-type', 'application/json');
            response.setHeader('cache-control', 'no-store');
            response.end(JSON.stringify(createManifest(modules)));
          } catch (error) {
            next(error);
          }
        });
      },
    },
  };
}

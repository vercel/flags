import { execFile } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import {
  createFlagsModulesIndex,
  describeConflicts,
  FlagsModuleConflictError,
  MANIFEST_FILE,
  removeFlagsFileDeclaration,
  watchFlagsModules,
  writeFlagsFilesDeclarations,
} from 'flags/tooling';
import type { NextConfig } from 'next';
import { checkedRewrites, precomputedRoutes } from './precomputed-routes';

/**
 * The module behind the alias `flags/framework`: the binding of Next.js.
 */
const BINDING = '@flags-sdk/next/binding';

/**
 * The module behind the alias `flags/modules`: the modules of the
 * application for the manifest, which the loader of the manifest fills.
 */
const MODULES = '@flags-sdk/next/modules';

const MANIFEST_LOADER = '@flags-sdk/next/manifest-loader';
const FLAGS_FILE_LOADER = '@flags-sdk/next/flags-file-loader';
// The module of the list of the modules, in the build of this package
const modulesModule = /[\\/]dist[\\/]modules\.c?js$/;

export interface FlagsPluginOptions {
  /** Set to false when TypeScript uses the flags content mapper. */
  declarations?: boolean;
  /**
   * The directory of the application, where the plugin looks for flags
   * modules (`*.flags.ts`, `*.flags.js`, …). The default is the current
   * directory.
   */
  readonly dir?: string;
}

type NextConfigFunction<T> = (
  phase: string,
  context: { defaultConfig: T },
) => T | Promise<T>;

// The phases of Next.js, as in next/constants
const PHASE_DEVELOPMENT_SERVER = 'phase-development-server';
const PHASE_PRODUCTION_BUILD = 'phase-production-build';

/**
 * The file with the list of the flags modules, which the loader of the
 * manifest reads: in `node_modules/.cache` of the project. Not in
 * `distDir`, because Turbopack does not watch the files of `distDir`, so a
 * new list there would not run the loader again.
 *
 * @internal
 */
export function modulesFileOf(projectDir: string): string {
  return resolve(
    projectDir,
    'node_modules',
    '.cache',
    '@flags-sdk',
    'next',
    'flags-modules.json',
  );
}

/**
 * Writes the list of the flags modules, if it changed. A changed file makes
 * Turbopack run the loader of the manifest again, so an equal list is not
 * written. Through a rename, so that the loader never reads half a file.
 *
 * @internal
 */
export function writeModulesFile(
  file: string,
  modules: string[],
  conflicts: string[][] = [],
): void {
  const list = conflicts.length > 0 ? { modules, conflicts } : { modules };
  const content = `${JSON.stringify(list, null, 2)}\n`;
  try {
    if (readFileSync(file, 'utf8') === content) {
      return;
    }
  } catch {
    // Not written yet
  }
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, content);
  renameSync(temporary, file);
}

// One watch for each list file in the process. Next.js can load the
// configuration more than once.
const watches = new Map<string, () => void>();

/**
 * Finds the flags modules one time for the phase, and writes their list
 * for the loader of the manifest. In `next dev`, a watch keeps the list up
 * to date. It reads only the files which change, and never node_modules.
 *
 * A flags module with two formats, e.g. `shop.flags.ts` and `shop.flags`,
 * fails `next build`. In `next dev`, it is logged, and the loader shows it
 * as the error of the manifest route.
 */
function prepareModules(
  phase: string,
  dir: string,
  file: string,
  declarations: boolean,
): void {
  if (phase !== PHASE_DEVELOPMENT_SERVER && phase !== PHASE_PRODUCTION_BUILD) {
    return;
  }
  if (watches.has(file)) {
    return;
  }
  const index = createFlagsModulesIndex(dir);
  if (phase === PHASE_PRODUCTION_BUILD && index.conflicts().length > 0) {
    throw new FlagsModuleConflictError(index.conflicts());
  }
  // The declaration files of the flags files, so that the type check of
  // next build and the editor find the types before a loader runs
  const errors = declarations
    ? writeFlagsFilesDeclarations(dir, index.modules())
    : [];
  if (phase === PHASE_PRODUCTION_BUILD && errors.length > 0) {
    throw new Error(errors.map((error) => error.message).join('\n\n'));
  }
  for (const error of errors) {
    console.error(error.message);
  }
  let previous = new Set(index.modules());
  const write = (modules: string[], conflicts: string[][]) => {
    if (conflicts.length > 0) {
      console.error(describeConflicts(conflicts));
    }
    writeModulesFile(file, modules, conflicts);
    if (!declarations) {
      return;
    }
    // A new flags file gets its types, and a removed one loses them
    const added = modules.filter((id) => !previous.has(id));
    for (const error of writeFlagsFilesDeclarations(dir, added)) {
      console.error(error.message);
    }
    for (const id of previous) {
      if (id.endsWith('.flags') && !modules.includes(id)) {
        removeFlagsFileDeclaration(join(dir, id));
      }
    }
    previous = new Set(modules);
  };
  write(index.modules(), index.conflicts());
  if (phase === PHASE_DEVELOPMENT_SERVER) {
    watches.set(file, watchFlagsModules(dir, write, index));
  }
}

type TurbopackRules = NonNullable<
  NonNullable<NextConfig['turbopack']>['rules']
>;

// Calls the compiled route of the manifest, and writes its result. In a
// separate process, so that the modules of the application do not run in
// the process of the build. It exits when the file is written: a module can
// open a connection when it loads, and the open connection must not keep
// the build waiting.
const writeManifestScript = `
const fs = require('node:fs');
const [route, output] = process.argv.slice(1);
const { routeModule } = require(route);
Promise.resolve(routeModule.userland.GET())
  .then(async (response) => {
    if (!response.ok) throw new Error('The route returned ' + response.status);
    fs.writeFileSync(output, JSON.stringify(await response.json(), null, 2));
    process.exit(0);
  })
  .catch((error) => {
    // Synchronous, so that exit does not cut off the message
    fs.writeSync(2, String(error && error.stack || error) + '\\n');
    process.exit(1);
  });
`;

/**
 * Writes `flags-manifest.json` into `distDir` after the compile, if the
 * application has the route of the manifest. The manifest is an optional
 * feature, so without the route there is no file.
 *
 * @internal
 */
export async function writeManifest(
  distDir: string,
  projectDir: string,
): Promise<void> {
  const output = join(distDir, MANIFEST_FILE);
  rmSync(output, { force: true });
  const route = join(
    distDir,
    'server/app/.well-known/flags/manifest.json/route.js',
  );
  if (!existsSync(route)) {
    return;
  }
  await promisify(execFile)(
    process.execPath,
    ['-e', writeManifestScript, route, output],
    {
      cwd: projectDir,
      env: {
        ...process.env,
        NODE_ENV: 'production',
        __FLAGS_WRITE_MANIFEST: '1',
      },
      timeout: 60_000,
    },
  ).catch((error: { stderr?: string }) => {
    throw new Error(
      `flags: Could not write ${MANIFEST_FILE}. ${error.stderr || String(error)}`,
    );
  });
}

function asArray<T>(value: T | readonly T[] | undefined): T[] {
  if (value === undefined) {
    return [];
  }
  if (Array.isArray(value)) {
    return [...value];
  }
  return [value as T];
}

/**
 * Turbopack: the loader of the manifest runs only for the module of the list
 * of this package (`@flags-sdk/next/modules`), which has the marker. It keeps the rules of the
 * configuration.
 */
function turbopackRules(
  existing: TurbopackRules | undefined,
  projectDir: string,
  modulesFile: string,
  declarations: boolean,
): TurbopackRules {
  const rules: TurbopackRules = { ...existing };
  // The flags files compile into JavaScript modules. In the browser, each
  // flag is a stub with its data, without the sources and the SDK, so that
  // client components can import a flags file, e.g. for the key of a flag.
  rules['*.flags'] = [
    ...asArray(rules['*.flags']),
    {
      condition: 'browser',
      loaders: [
        {
          loader: FLAGS_FILE_LOADER,
          options: {
            projectDir,
            ...(!declarations && { declarations }),
            target: 'browser',
          },
        },
      ],
      as: '*.js',
    },
    {
      condition: { not: 'browser' },
      loaders: [
        {
          loader: FLAGS_FILE_LOADER,
          options: {
            projectDir,
            ...(!declarations && { declarations }),
            target: 'server',
          },
        },
      ],
      as: '*.js',
    },
  ] as TurbopackRules[string];
  for (const glob of ['*.js', '*.cjs']) {
    rules[glob] = [
      ...asArray(rules[glob]),
      {
        condition: {
          all: [{ path: modulesModule }, { content: /flags:flags-modules/ }],
        },
        loaders: [
          { loader: MANIFEST_LOADER, options: { projectDir, modulesFile } },
        ],
      },
    ] as TurbopackRules[string];
  }
  return rules;
}

function addFlags<T extends object>(
  input: T,
  dir: string,
  modulesFile: string,
  declarations: boolean,
): T {
  // Typed loosely, so that a `next` version other than ours does not clash
  const config: NextConfig = input;
  const result: NextConfig = {
    ...config,
    compiler: {
      ...config.compiler,
      async runAfterProductionCompile(metadata) {
        await config.compiler?.runAfterProductionCompile?.(metadata);
        await writeManifest(metadata.distDir, metadata.projectDir);
      },
    },
    turbopack: {
      ...config.turbopack,
      resolveAlias: {
        ...config.turbopack?.resolveAlias,
        // flags imports flags/framework, so the SDK gets the current request
        // of Next.js from the binding
        'flags/framework': BINDING,
        // flags/manifest imports flags/modules, so that getManifest gets the
        // modules of the application
        'flags/modules': MODULES,
      },
      rules: turbopackRules(
        config.turbopack?.rules,
        dir,
        modulesFile,
        declarations,
      ),
    },
    // Next.js calls it only for a build with webpack
    webpack() {
      throw new Error(
        'flags: withFlags supports only Turbopack. Remove --webpack from next dev and next build.',
      );
    },
  };
  return result as T;
}

/**
 * Connects the Flags SDK to Next.js:
 *
 * - It points the alias `flags/framework` to the binding of Next.js, so
 *   that a flag gets the current request of the App Router from `headers()`
 *   and `cookies()`.
 * - It compiles the flags files (`*.flags`) with a loader, and writes their
 *   declaration files (`shop.flags.d.ts`) for TypeScript.
 * - The route `@flags-sdk/next/manifest` gets the flags modules
 *   (`*.flags.ts`, `*.flags.js`, …) and the source modules
 *   (`flags/sources/<name>.ts`), and `next build` writes
 *   `flags-manifest.json` into `distDir`.
 *
 * `next dev` and `next build` find the flags modules one time. In `next dev`,
 * a watch keeps their list up to date, without node_modules, the output of
 * builds and hidden directories.
 *
 * It supports only Turbopack, and keeps the aliases and the rules of the
 * configuration. A build with webpack throws. It returns a function of the
 * phase, and the configuration can also be a function of the phase, as in
 * `next.config.ts`.
 *
 * @example
 * ```ts
 * // next.config.ts
 * import { withFlags } from '@flags-sdk/next/plugin';
 *
 * export default withFlags({});
 * ```
 */
export function withFlags<T extends object>(
  config: T | NextConfigFunction<T>,
  options: FlagsPluginOptions = {},
): NextConfigFunction<T> {
  const dir = options.dir ?? process.cwd();
  return async (phase, context) => {
    const resolved =
      typeof config === 'function'
        ? await (config as NextConfigFunction<T>)(phase, context)
        : config;
    // The project of Next.js: Next.js loads the configuration there
    const modulesFile = modulesFileOf(process.cwd());
    prepareModules(phase, dir, modulesFile, options.declarations ?? true);
    const result = addFlags(
      resolved,
      dir,
      modulesFile,
      options.declarations ?? true,
    );
    if (
      phase === PHASE_DEVELOPMENT_SERVER ||
      phase === PHASE_PRODUCTION_BUILD
    ) {
      const routes = await precomputedRoutes(dir, result);
      if (routes) {
        const config: NextConfig = result;
        if (config.rewrites) {
          config.rewrites = checkedRewrites(config.rewrites, routes);
        }
        config.env = {
          ...config.env,
          FLAGS_PRECOMPUTED_ROUTES: JSON.stringify(routes),
        };
      }
    }
    return result;
  };
}

/**
 * The manifest of the flags of an application, e.g. for Flags Explorer. A
 * framework plugin imports the flags modules (`*.flags.ts`, `*.flags.js`, …) and
 * gives their exports to `createManifest`.
 *
 * The manifest comes only from the exported objects. It does not evaluate
 * flags.
 */

import { modules, provided } from 'flags/modules';

export type { FlagsModuleImport } from './modules-module';

import {
  isSourceModuleId,
  SOURCE_MODULE_EXPORTS,
  sourceNameOf,
} from './lib/source-modules';
import {
  type AnySource,
  isSource,
  sourceModuleExports,
  sourceOf,
  staticOriginOf,
} from './source';

/**
 * A flags module, e.g. `shop.flags.ts`, and its exports.
 */
export interface FlagsModule {
  /**
   * The path of the module, relative to the project, e.g. `flags.ts`.
   */
  readonly id: string;
  /**
   * The module namespace object, e.g. of `import()`.
   */
  readonly exports: Record<string, unknown>;
}

/**
 * Where a flag is declared in the code.
 */
export interface FlagDeclaration {
  readonly module: string;
  readonly export: string;
}

/**
 * The type of the values of a flag.
 */
export type FlagType = 'boolean' | 'string' | 'number' | 'object';

/**
 * A value of a flag, as JSON.
 */
export type FlagManifestValue =
  | boolean
  | string
  | number
  | null
  | readonly FlagManifestValue[]
  | { readonly [key: string]: FlagManifestValue };

/**
 * A value which a flag can return, with an optional label.
 */
export interface FlagManifestOption {
  readonly value: FlagManifestValue;
  readonly label?: string;
}

/**
 * What the manifest knows about one flag. The fields have the names of the
 * definitions of Flags Explorer.
 */
export interface FlagManifestDefinition {
  /**
   * The type of the values. It comes from `defaultValue`, or from `options`
   * when all options have the same type. Without them, it is not known.
   */
  readonly type?: FlagType;
  readonly options?: readonly FlagManifestOption[];
  readonly defaultValue?: FlagManifestValue;
  readonly description?: string;
  /**
   * Always `true`: the flag is declared in the code of the application.
   */
  readonly declaredInCode: true;
  /**
   * The name of the source of the flag in `sources`, if the flag has the
   * source of a source module.
   */
  readonly source?: string;
  /**
   * Where the flag is managed, if it is not the `origin` of its source: the
   * origin of the flag itself, or of each flag of its source.
   */
  readonly origin?: FlagManifestOrigin;
  /**
   * The exports which declare the flag. Usually one.
   */
  readonly declarations: readonly FlagDeclaration[];
}

/**
 * Where flags are managed: a URL, or an object such as
 * `{ provider: 'vercel', projectId }`.
 */
export type FlagManifestOrigin = string | Readonly<Record<string, unknown>>;

/**
 * A source of the flags: a source module, e.g. `flags/sources/shop.ts`.
 */
export interface FlagManifestSource {
  /**
   * The path of the source module, relative to the project.
   */
  readonly module: string;
  /**
   * Where the flags of the source are managed, if it is the same for each
   * flag. The origin of a flag is its `origin`, else this one.
   */
  readonly origin?: FlagManifestOrigin;
}

export interface FlagsManifest {
  readonly version: 1;
  /**
   * The sources, by their names: the names of the source modules, e.g.
   * `shop` for `flags/sources/shop.ts`. In the order of the names.
   */
  readonly sources: Readonly<Record<string, FlagManifestSource>>;
  /**
   * The flags, by key, in the order of their keys.
   */
  readonly definitions: Readonly<Record<string, FlagManifestDefinition>>;
}

/**
 * The fields of an exported flag which the manifest reads, e.g. of `flag()`.
 */
interface ExportedFlag {
  readonly key: string;
  readonly options?: unknown;
  readonly defaultValue?: unknown;
  readonly description?: unknown;
  readonly source?: unknown;
  readonly type?: unknown;
  readonly origin?: unknown;
}

/**
 * Whether an export is a flag: an object or a function with a key. A flag
 * of `flag()` is a function with a key.
 *
 * @internal
 */
export function isExportedFlag(value: unknown): value is ExportedFlag {
  return (
    (typeof value === 'object' || typeof value === 'function') &&
    value !== null &&
    typeof (value as { key?: unknown }).key === 'string' &&
    (value as { key: string }).key !== ''
  );
}

function isFlagType(value: unknown): value is FlagType {
  return (
    value === 'boolean' ||
    value === 'string' ||
    value === 'number' ||
    value === 'object'
  );
}

function typeOf(value: unknown): FlagType {
  switch (typeof value) {
    case 'boolean':
    case 'string':
    case 'number':
      return typeof value as FlagType;
    default:
      return 'object';
  }
}

/**
 * The options as objects with a value. `flag()` already gives objects, but
 * a plain object can also have values as options.
 */
function normalizeOptions(
  options: readonly unknown[],
  where: string,
): FlagManifestOption[] {
  return options.map((option) => {
    if (typeof option !== 'object' || option === null) {
      return { value: option as FlagManifestValue };
    }
    if (!('value' in option)) {
      throw new Error(
        `flags: An option of ${where} is an object without a value.`,
      );
    }
    const { value, label } = option as { value: unknown; label?: unknown };
    if (label !== undefined && typeof label !== 'string') {
      throw new Error(
        `flags: The label of an option of ${where} is not a string.`,
      );
    }
    return {
      value: value as FlagManifestValue,
      ...(label !== undefined ? { label } : {}),
    };
  });
}

function inferType(
  defaultValue: unknown,
  options: readonly FlagManifestOption[] | undefined,
): FlagType | undefined {
  if (defaultValue !== undefined) {
    return typeOf(defaultValue);
  }
  if (!options || options.length === 0) {
    return undefined;
  }
  const types = new Set(options.map((option) => typeOf(option.value)));
  if (types.size !== 1) {
    return undefined;
  }
  return [...types][0];
}

function definitionOf(
  flag: ExportedFlag,
  where: string,
): Omit<FlagManifestDefinition, 'declarations'> {
  if (flag.options !== undefined && !Array.isArray(flag.options)) {
    throw new Error(`flags: The options of ${where} must be an array.`);
  }
  if (flag.description !== undefined && typeof flag.description !== 'string') {
    throw new Error(`flags: The description of ${where} must be a string.`);
  }
  const options = flag.options
    ? normalizeOptions(flag.options, where)
    : undefined;
  if (flag.type !== undefined && !isFlagType(flag.type)) {
    throw new Error(
      `flags: The type of ${where} must be "boolean", "string", "number" or "object".`,
    );
  }
  // The declared type, e.g. of a flags file, else the inferred type
  const type = flag.type ?? inferType(flag.defaultValue, options);
  return {
    ...(type ? { type } : {}),
    ...(options ? { options } : {}),
    ...(flag.defaultValue !== undefined
      ? { defaultValue: flag.defaultValue as FlagManifestValue }
      : {}),
    ...(flag.description !== undefined
      ? { description: flag.description }
      : {}),
    declaredInCode: true,
  };
}

function isOrigin(value: unknown): value is FlagManifestOrigin {
  return (
    typeof value === 'string' ||
    (typeof value === 'object' && value !== null && !Array.isArray(value))
  );
}

/**
 * The origin of a flag of a source for its definition: the origin of the
 * flag, unless it is the origin of its source, which `sources` has.
 */
function originOfDefinition(
  flag: ExportedFlag,
  where: string,
  source: AnySource | undefined,
): FlagManifestOrigin | undefined {
  // Only for the flags of a source: an object which is not a flag of this
  // SDK, e.g. a flag of v4, can have an origin with credentials, e.g. the
  // SDK key of vercelAdapter, and the manifest of the build must not store
  // them.
  if (flag.origin === undefined || flag.source === undefined) {
    return undefined;
  }
  if (!isOrigin(flag.origin)) {
    throw new Error(
      `flags: The origin of ${where} must be a string or an object.`,
    );
  }
  const sourceOrigin = source ? staticOriginOf(source) : undefined;
  if (
    sourceOrigin !== undefined &&
    stableStringify(sourceOrigin) === stableStringify(flag.origin)
  ) {
    return undefined;
  }
  return flag.origin;
}

/**
 * JSON with the keys of each object in order, so that two equal
 * definitions give the same text.
 */
function stableStringify(value: unknown): string {
  return JSON.stringify(value, (_key, nested: unknown) => {
    if (
      typeof nested !== 'object' ||
      nested === null ||
      Array.isArray(nested)
    ) {
      return nested;
    }
    return Object.fromEntries(
      Object.entries(nested).sort(([a], [b]) => compare(a, b)),
    );
  });
}

function compare(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

/**
 * The import of a flags module, without its format: `lib/shop.flags` for
 * `lib/shop.flags.ts`.
 */
function importPathOf(id: string): string {
  return id.replace(/\.flags\.[^./]+$/, '.flags');
}

function assertOneFormat(modules: readonly FlagsModule[]): void {
  const seen = new Map<string, string>();
  for (const { id } of modules) {
    const path = importPathOf(id);
    const other = seen.get(path);
    if (other !== undefined) {
      throw new Error(
        `flags: ${other} and ${id} are the same flags module "./${path.slice(path.lastIndexOf('/') + 1)}". Keep one of them.`,
      );
    }
    seen.set(path, id);
  }
}

/**
 * The sources of the source modules, by their names. Throws if a source
 * module is not valid, or if two source modules have the same name.
 */
/**
 * Throws if another source module gives the same source. The SDK keys a
 * source by its exports, not by its file, because a bundler can wrap the
 * namespace of a module in a new object. Two source modules with the same
 * exports, e.g. the same shared provider and no getEvaluationContext, are
 * thus one source, and the manifest can not tell to which of the two names
 * a flag belongs.
 */
function assertDistinctSource(
  sources: ReadonlyMap<string, { id: string; source: AnySource }>,
  name: string,
  id: string,
  source: AnySource,
): void {
  for (const [otherName, other] of sources) {
    if (other.source === source) {
      throw new Error(
        `flags: ${other.id} and ${id} have the same exports, so they are one source, and the manifest can not tell which flags belong to "${otherName}" and which to "${name}". Keep one of them, or give each its own exports, e.g. its own getEvaluationContext.`,
      );
    }
  }
}

function sourcesOf(modules: readonly FlagsModule[]): Map<
  string,
  {
    id: string;
    source: AnySource;
  }
> {
  const sources = new Map<string, { id: string; source: AnySource }>();
  for (const module of modules) {
    const name = sourceNameOf(module.id) as string;
    const other = sources.get(name);
    if (other) {
      throw new Error(
        `flags: ${other.id} and ${module.id} are the same source "${name}". Keep one of them.`,
      );
    }
    // The exports in default, if the source module is CommonJS
    const exports = sourceModuleExports(module.exports) as Record<
      string,
      unknown
    >;
    for (const exported of Object.keys(exports)) {
      if (!SOURCE_MODULE_EXPORTS.includes(exported)) {
        throw new Error(
          `flags: Export "${exported}" of ${module.id} is not allowed. A source module exports only provider and getEvaluationContext.`,
        );
      }
    }
    if (exports.provider === undefined) {
      throw new Error(
        `flags: The source module ${module.id} must export its OpenFeature provider, e.g. export const provider = new VercelProvider();`,
      );
    }
    const source = sourceOf(exports) as AnySource;
    assertDistinctSource(sources, name, module.id, source);
    sources.set(name, { id: module.id, source });
  }
  return sources;
}

/**
 * Creates the manifest from the exports of the flags modules
 * (`*.flags.ts`, `*.flags.js`, …) and of the source modules
 * (`flags/sources/<name>.ts`). The id of a module tells which kind it is.
 *
 * Throws if an export is not a flag, because a flags module exports only
 * flags. Two exports with the same key must declare the same flag. Throws
 * if a flags module has two formats, e.g. `shop.flags.ts` and
 * `shop.flags.js`: both are the module `./shop.flags`.
 *
 * A source module exports only `provider` and `getEvaluationContext`. A flag
 * whose source is a source module gets the name of the source.
 *
 * @example
 * ```ts
 * const manifest = createManifest([
 *   { id: 'flags.ts', exports: await import('./flags') },
 * ]);
 * ```
 */
export function createManifest(modules: readonly FlagsModule[]): FlagsManifest {
  const found = new Map<
    string,
    {
      definition: Omit<FlagManifestDefinition, 'declarations'>;
      declarations: FlagDeclaration[];
    }
  >();
  const flagsModules = modules.filter(({ id }) => !isSourceModuleId(id));
  const sources = sourcesOf(modules.filter(({ id }) => isSourceModuleId(id)));
  const namesOfSources = new Map(
    [...sources].map(([name, { source }]) => [source, name]),
  );
  assertOneFormat(flagsModules);
  for (const module of flagsModules) {
    for (const [name, value] of Object.entries(module.exports)) {
      if (isSource(value)) {
        throw new Error(
          `flags: Export "${name}" of ${module.id} is a source. A flags module exports only flags, so put the source into flags/sources/<name>.ts and import it.`,
        );
      }
      if (!isExportedFlag(value)) {
        throw new Error(
          `flags: Export "${name}" of ${module.id} is not a flag. A flags module exports only flags.`,
        );
      }
      const where = `flag "${value.key}" (export "${name}" of ${module.id})`;
      const sourceName =
        value.source === undefined
          ? undefined
          : namesOfSources.get(value.source as AnySource);
      const origin = originOfDefinition(
        value,
        where,
        sourceName === undefined ? undefined : sources.get(sourceName)?.source,
      );
      const definition = {
        ...definitionOf(value, where),
        ...(sourceName === undefined ? {} : { source: sourceName }),
        ...(origin === undefined ? {} : { origin }),
      };
      const declaration = { module: module.id, export: name };
      const existing = found.get(value.key);
      if (!existing) {
        found.set(value.key, { definition, declarations: [declaration] });
        continue;
      }
      if (
        stableStringify(existing.definition) !== stableStringify(definition)
      ) {
        const first = existing.declarations[0];
        throw new Error(
          `flags: Flag "${value.key}" is declared two times with different values: export "${first?.export}" of ${first?.module}, and export "${name}" of ${module.id}.`,
        );
      }
      existing.declarations.push(declaration);
    }
  }

  const definitions = Object.fromEntries(
    [...found.entries()]
      .sort(([a], [b]) => compare(a, b))
      .map(([key, { definition, declarations }]) => [
        key,
        { ...definition, declarations },
      ]),
  );
  const manifestSources = Object.fromEntries(
    [...sources]
      .sort(([a], [b]) => compare(a, b))
      .map(([name, { id, source }]) => {
        const origin = staticOriginOf(source);
        return [
          name,
          { module: id, ...(origin === undefined ? {} : { origin }) },
        ];
      }),
  );
  return { version: 1, sources: manifestSources, definitions };
}

const flagTypes = ['boolean', 'string', 'number', 'object'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Checks a flags manifest, e.g. after a tool reads `flags-manifest.json`.
 * Throws if it does not follow version 1 of the format. Fields which are not
 * known are allowed, so that later versions can add them.
 */
export function validateFlagsManifest(value: unknown): FlagsManifest {
  const fail = (message: string): never => {
    throw new TypeError(`flags: The flags manifest is not valid: ${message}`);
  };
  if (!isRecord(value)) {
    return fail('it is not an object.');
  }
  if (value.version !== 1) {
    return fail('the version is not 1.');
  }
  if (!isRecord(value.sources)) {
    return fail('sources is missing.');
  }
  if (!isRecord(value.definitions)) {
    return fail('definitions is missing.');
  }
  for (const [name, source] of Object.entries(value.sources)) {
    if (!isRecord(source) || typeof source.module !== 'string') {
      fail(`source "${name}" has no module.`);
    }
    if (
      (source as Record<string, unknown>).origin !== undefined &&
      !isOrigin((source as Record<string, unknown>).origin)
    ) {
      fail(`the origin of source "${name}" must be a string or an object.`);
    }
  }
  const keys = Object.keys(value.definitions);
  if (keys.some((key, i) => i > 0 && (keys[i - 1] as string) > key)) {
    fail('the definitions are not sorted by key.');
  }
  for (const [key, definition] of Object.entries(value.definitions)) {
    if (!isRecord(definition)) {
      return fail(`flag "${key}" is not an object.`);
    }
    if (
      definition.type !== undefined &&
      !flagTypes.includes(definition.type as string)
    ) {
      fail(`flag "${key}" has no valid type.`);
    }
    if (definition.declaredInCode !== true) {
      fail(`flag "${key}" must have declaredInCode: true.`);
    }
    if (definition.origin !== undefined && !isOrigin(definition.origin)) {
      fail(`the origin of flag "${key}" must be a string or an object.`);
    }
    if (
      definition.source !== undefined &&
      (typeof definition.source !== 'string' ||
        !Object.hasOwn(value.sources, definition.source))
    ) {
      fail(`flag "${key}" refers to a source which is not known.`);
    }
    if (
      !Array.isArray(definition.declarations) ||
      definition.declarations.length === 0 ||
      !definition.declarations.every(
        (declaration) =>
          isRecord(declaration) &&
          typeof declaration.module === 'string' &&
          typeof declaration.export === 'string',
      )
    ) {
      fail(`flag "${key}" has no valid declarations.`);
    }
    if (
      definition.options !== undefined &&
      (!Array.isArray(definition.options) ||
        !definition.options.every((o) => isRecord(o) && 'value' in o))
    ) {
      fail(`the options of flag "${key}" must be objects with a value.`);
    }
  }
  return value as unknown as FlagsManifest;
}

/**
 * The manifest of the flags of the application, e.g. for a page which shows
 * the flags in development. It imports the flags modules, the flags files
 * and the source modules which the build plugin of the framework found, and
 * creates the manifest from their exports. It evaluates no flag.
 *
 * - It works in development and in a build, in server code.
 * - It needs the build plugin of the framework, e.g. `withFlags` of
 *   `@flags-sdk/next/plugin` or `flags()` of `@flags-sdk/sveltekit/vite`.
 *   The plugin points `flags/modules` to the list of the modules. Without
 *   it, `getManifest` throws.
 * - The manifest describes all flags of the application. Do not show it to
 *   each visitor in production: protect the page, e.g. with `verifyAccess`
 *   of `flags`, or render it only in development.
 *
 * @example
 * ```tsx
 * // app/debug/flags/page.tsx
 * import { getManifest } from 'flags/manifest';
 *
 * export default async function Page() {
 *   const manifest = await getManifest();
 *   return <pre>{JSON.stringify(manifest, null, 2)}</pre>;
 * }
 * ```
 */
export async function getManifest(): Promise<FlagsManifest> {
  if (!provided) {
    throw new Error(
      'flags: getManifest() needs the build plugin of a framework, which gives the modules of the application: withFlags of @flags-sdk/next/plugin, or flags() of @flags-sdk/sveltekit/vite.',
    );
  }
  return createManifest(
    await Promise.all(
      modules.map(async (module) => ({
        id: module.id,
        exports: { ...(await module.load()) },
      })),
    ),
  );
}

/**
 * The rules for source modules: `flags/sources/<name>.ts` in the directory
 * of the application or in its `src` directory. The name of the file is the
 * name of the source.
 */

const extensions = 'ts|tsx|mts|cts|js|jsx|mjs|cjs';

/**
 * The name of a source: it starts with a letter, and has only letters,
 * digits, `-` and `_`, as in flags files (`source shop`). So `shop.test.ts`,
 * `shop.d.ts` and `_shared.ts` are not sources.
 */
const sourceName = '[A-Za-z][A-Za-z0-9_-]*';

/**
 * The id of a source module, relative to the project and with `/`.
 */
const sourceModuleId = new RegExp(
  `^(?:src/)?flags/sources/(${sourceName})\\.(?:${extensions})$`,
);

/**
 * The name of a file which can be a source module, whatever its directory.
 */
const sourceModuleName = new RegExp(`^${sourceName}\\.(?:${extensions})$`);

/**
 * The directories of the source modules, relative to the project, in the
 * order of their priority.
 */
export const SOURCE_DIRECTORIES: readonly string[] = [
  'flags/sources',
  'src/flags/sources',
];

/**
 * The extensions of source modules, in the order in which a compiler of a
 * flags file looks for them.
 */
export const SOURCE_MODULE_EXTENSIONS: readonly string[] = extensions
  .split('|')
  .map((extension) => `.${extension}`);

/**
 * Whether a file can be a source module by its name and the names of its
 * two parent directories, e.g. `…/flags/sources/shop.ts`. `isSourceModuleId`
 * checks the full path.
 */
export function isSourceModuleCandidate(path: string): boolean {
  const parts = path.split(/[\\/]/);
  const name = parts.at(-1) ?? '';
  return (
    parts.at(-2) === 'sources' &&
    parts.at(-3) === 'flags' &&
    sourceModuleName.test(name)
  );
}

/**
 * Whether an id, relative to the project and with `/`, is a source module,
 * e.g. `flags/sources/shop.ts` or `src/flags/sources/shop.ts`.
 */
export function isSourceModuleId(id: string): boolean {
  return sourceModuleId.test(id);
}

/**
 * The name of the source of a source module, e.g. `shop` for
 * `flags/sources/shop.ts`.
 */
export function sourceNameOf(id: string): string | undefined {
  return sourceModuleId.exec(id)?.[1];
}

/**
 * The exports which a source module can have.
 */
export const SOURCE_MODULE_EXPORTS: readonly string[] = [
  'provider',
  'getEvaluationContext',
  'origin',
];

/**
 * The rules for source modules: `flags/sources/<name>.ts` in the directory
 * of the application or in its `src` directory. The name of the file is the
 * name of the source.
 */

const extensions = 'ts|tsx|mts|cts|js|jsx|mjs|cjs';

/**
 * The id of a source module, relative to the project and with `/`. The name
 * of the source has no dot, so that e.g. `shop.test.ts` and `shop.d.ts` are
 * not sources.
 */
const sourceModuleId = new RegExp(
  `^(?:src/)?flags/sources/([^./]+)\\.(?:${extensions})$`,
);

/**
 * The name of a file which can be a source module, whatever its directory.
 */
const sourceModuleName = new RegExp(`^[^./]+\\.(?:${extensions})$`);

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
  'adapter',
  'getEvaluationContext',
];

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { parse } from '@babel/parser';
import { createPathsMatcher, getTsconfig } from 'get-tsconfig';
import {
  findFlagsModules,
  isFlagsFileName,
  walk,
} from '../lib/find-flags-modules';
import { formatDiagnostic } from './compile';
import { parseFlagsFile } from './document';

function isApplicationModule(path: string): boolean {
  return (
    /\.[cm]?[jt]sx?$/.test(path) &&
    !/\.(?:d|test|spec|stories)\.[^.]+$/.test(path) &&
    !/(^|[/\\])(?:test|tests|__tests__|__mocks__|playwright|scripts)[/\\]/.test(
      path,
    )
  );
}

function findProjectConfig(projectDir: string) {
  let dir = resolve(projectDir);
  while (true) {
    for (const name of ['tsconfig.json', 'jsconfig.json']) {
      if (existsSync(join(dir, name))) {
        return getTsconfig(dir, name);
      }
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function checkImports(
  projectDir: string,
  files: Set<string>,
  unused: Map<string, string>,
): string[] {
  const errors: string[] = [];
  const config = findProjectConfig(projectDir);
  const match = config && createPathsMatcher(config);
  walk(
    projectDir,
    (path) => {
      const text = readFileSync(path, 'utf8');
      // Avoid parsing unrelated files, including bundles that access RegExp.flags.
      if (!/\.flags['"]/.test(text)) {
        return;
      }
      let program: ReturnType<typeof parse>['program'];
      try {
        program = parse(text, {
          sourceType: 'unambiguous',
          plugins: [
            'typescript',
            'decorators-legacy',
            ...(/\.[cm]?ts$/.test(path) ? [] : ['jsx' as const]),
          ],
        }).program;
      } catch (error) {
        errors.push(`${relative(projectDir, path)}: ${String(error)}`);
        return;
      }
      for (const node of program.body) {
        // A namespace import for automatic discovery includes every export.
        if (node.type !== 'ImportDeclaration' || node.importKind === 'type') {
          continue;
        }
        const source = node.source.value;
        if (!source.endsWith('.flags')) {
          continue;
        }
        const paths = source.startsWith('.')
          ? [resolve(dirname(path), source)]
          : (match?.(source) ?? []);
        const file = paths
          .map((candidate) =>
            relative(projectDir, candidate).split(sep).join('/'),
          )
          .find((id) => files.has(id));
        if (!file) {
          continue;
        }
        for (const specifier of node.specifiers) {
          if (
            specifier.type !== 'ImportSpecifier' ||
            specifier.importKind === 'type'
          ) {
            continue;
          }
          const { imported } = specifier;
          const name =
            imported.type === 'Identifier' ? imported.name : imported.value;
          unused.delete(`${file}#${name}`);
        }
      }
    },
    undefined,
    (path) => isApplicationModule(relative(projectDir, path)),
  );
  return errors;
}

/** Check named imports without loading the application, its providers or generated declarations. */
export function checkUnusedFlags(
  projectDir: string,
  ignore: readonly string[] = [],
): string[] {
  const errors: string[] = [];
  const files = new Set(findFlagsModules(projectDir).filter(isFlagsFileName));
  const unused = new Map<string, string>();
  for (const file of files) {
    const text = readFileSync(join(projectDir, file), 'utf8');
    const { flags, diagnostics } = parseFlagsFile(text);
    for (const diagnostic of diagnostics) {
      if (diagnostic.severity === 'error') {
        errors.push(formatDiagnostic(file, text, diagnostic));
      }
    }
    for (const { name, nameSpan } of flags) {
      const line = text.slice(0, nameSpan.start).split('\n').length;
      unused.set(`${file}#${name}`, `${file}:${line}: unused flag "${name}"`);
    }
  }
  if (errors.length > 0) {
    return errors;
  }

  if (unused.size > 0) {
    errors.push(...checkImports(projectDir, files, unused));
  }

  if (errors.length > 0) {
    return errors;
  }
  for (const id of ignore) {
    if (!unused.delete(id)) {
      errors.push(`Remove obsolete flag exception: ${id}`);
    }
  }
  return [...errors, ...unused.values()];
}

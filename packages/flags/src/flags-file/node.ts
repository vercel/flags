/**
 * Compiles flags files for Node.js without a bundler, for `flags/register`.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  compileFlagsFile,
  findProjectDirectory,
  formatDiagnostic,
  writeFlagsFileDeclaration,
} from './compile';

/**
 * The format of the module of a flags file, as Node.js does it for a `.js`
 * file: an ES module in a package with `"type": "module"`, else CommonJS.
 * Node.js 22 can not load the other format in each case, e.g. a CommonJS
 * script which requires an ES module that imports `flags`.
 */
export function moduleFormatOf(fileName: string): 'module' | 'commonjs' {
  try {
    const manifest = JSON.parse(
      readFileSync(
        join(findProjectDirectory(fileName), 'package.json'),
        'utf8',
      ),
    ) as { type?: unknown };
    return manifest.type === 'module' ? 'module' : 'commonjs';
  } catch {
    return 'commonjs';
  }
}

/**
 * The code of the module of a flags file. It also writes the declaration
 * file, if it changed, and logs the warnings. Throws a `FlagsFileError` for
 * a flags file with errors.
 */
export function compileForNode(
  fileName: string,
  format: 'module' | 'commonjs',
): string {
  const text = readFileSync(fileName, 'utf8');
  const result = compileFlagsFile(text, {
    fileName,
    projectDir: findProjectDirectory(fileName),
    format,
  });
  for (const warning of result.warnings) {
    console.warn(formatDiagnostic(fileName, text, warning));
  }
  try {
    writeFlagsFileDeclaration(fileName, result.declaration);
  } catch {
    // The types are a convenience: the module is what counts
  }
  return result.code;
}

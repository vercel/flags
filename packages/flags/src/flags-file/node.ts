/**
 * Compiles flags files for Node.js without a bundler, for `flags/register`.
 */
import { readFileSync } from 'node:fs';
import {
  compileFlagsFile,
  findProjectDirectory,
  formatDiagnostic,
  writeFlagsFileDeclaration,
} from './compile';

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
    emit: ['code', 'declarations'],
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

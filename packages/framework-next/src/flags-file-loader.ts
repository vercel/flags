/**
 * The loader of `withFlags` for flags files (`*.flags`): it compiles a
 * flags file into a module with `flag()` and its source modules, and writes
 * its declaration file (`shop.flags.d.ts`) for TypeScript. For the browser,
 * it compiles stubs with the data of the flags, without imports.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  compileFlagsFile,
  formatDiagnostic,
  writeFlagsFileDeclaration,
} from 'flags/tooling';

interface LoaderContext {
  readonly resourcePath: string;
  getOptions(): {
    projectDir: string;
    declarations?: boolean;
    target?: 'server' | 'browser';
  };
  addDependency(file: string): void;
  addContextDependency?(directory: string): void;
  emitWarning?(warning: Error): void;
}

// The directories of the source modules, as in flags/tooling
const SOURCE_DIRECTORIES = ['flags/sources', 'src/flags/sources'];

export default function flagsFileLoader(
  this: LoaderContext,
  source: string,
): string {
  const {
    projectDir,
    declarations = true,
    target = 'server',
  } = this.getOptions();
  // A new or removed source module changes the module. The directories
  // are small, so a watch of them is cheap.
  for (const directory of SOURCE_DIRECTORIES) {
    const path = join(projectDir, directory);
    if (existsSync(path)) {
      this.addContextDependency?.(path);
    }
  }
  const result = compileFlagsFile(source, {
    emit: declarations ? ['code', 'declarations'] : ['code'],
    fileName: this.resourcePath,
    projectDir,
    target,
  });
  for (const file of result.sources) {
    this.addDependency(file);
  }
  for (const warning of result.warnings) {
    this.emitWarning?.(
      new Error(formatDiagnostic(this.resourcePath, source, warning)),
    );
  }
  if (result.declaration !== undefined) {
    writeFlagsFileDeclaration(this.resourcePath, result.declaration);
  }
  return result.code;
}

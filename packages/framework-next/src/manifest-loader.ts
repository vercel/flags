/**
 * The loader of `withFlags` for the module `@flags-sdk/next/manifest`. It puts
 * an import of each module with the `'use flags'` directive into the module,
 * so that the bundler of Next.js compiles them.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { findFlagsModules } from 'flags/tooling';

interface LoaderContext {
  readonly resourcePath: string;
  getOptions(): { projectDir: string; modulesFile?: string };
  addDependency(file: string): void;
}

/**
 * The flags modules: from the list which `withFlags` writes, or else from a
 * scan. Turbopack runs the loader again when the list changes. The loader
 * never watches a directory: Turbopack watches each directory with all its
 * subdirectories, also node_modules, and follows symbolic links there.
 */
function modulesOf(context: LoaderContext): string[] {
  const { projectDir, modulesFile } = context.getOptions();
  if (modulesFile) {
    context.addDependency(modulesFile);
    try {
      const { modules } = JSON.parse(readFileSync(modulesFile, 'utf8')) as {
        modules: string[];
      };
      return modules;
    } catch {
      // Not written, e.g. in a phase which withFlags does not prepare
    }
  }
  return findFlagsModules(projectDir);
}

// The build of this package keeps the comment, but can change the whitespace
const marker = /\/\*\s*flags:use-flags-modules\s*\*\/\s*\[\]/;

export default function manifestLoader(
  this: LoaderContext,
  source: string,
): string {
  if (!marker.test(source)) {
    return source;
  }
  const { projectDir } = this.getOptions();
  const from = dirname(this.resourcePath);
  const imports = modulesOf(this).map((id) => {
    let path = relative(from, join(projectDir, id)).split(sep).join('/');
    if (!path.startsWith('.')) {
      path = `./${path}`;
    }
    return `{ id: ${JSON.stringify(id)}, load: () => import(${JSON.stringify(path)}) }`;
  });
  return source.replace(marker, `[${imports.join(', ')}]`);
}

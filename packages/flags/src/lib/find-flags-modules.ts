import {
  type Dirent,
  type FSWatcher,
  readdirSync,
  statSync,
  watch,
} from 'node:fs';
import { join, relative, sep } from 'node:path';
import {
  isSourceModuleCandidate,
  isSourceModuleId,
  sourceNameOf,
} from './source-modules';

/**
 * The name of a flags module: `<name>.flags` with the extension of a
 * JavaScript or TypeScript module, e.g. `shop.flags.ts`. A declaration file,
 * e.g. `shop.d.flags.ts`, is not a flags module.
 */
const flagsModuleName = /\.flags\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
// Dependencies and the output of builds
const skipped = new Set(['node_modules', 'out', 'build', 'dist', 'coverage']);

/**
 * Whether the scan skips a file or a directory of this name: dependencies,
 * the output of builds, and hidden names, e.g. `.next` and `.git`.
 */
function isSkipped(name: string): boolean {
  return name.startsWith('.') || skipped.has(name);
}

/**
 * Whether a file name is the name of a flags module, e.g. `shop.flags.ts`.
 * The name alone counts: the content of the file is not read.
 */
export function isFlagsModuleName(name: string): boolean {
  return flagsModuleName.test(name) && !name.includes('.d.');
}

/**
 * Whether a file name is the name of a flags file, e.g. `shop.flags`. The
 * framework plugins compile it into a module.
 */
export function isFlagsFileName(name: string): boolean {
  return name.endsWith('.flags') && name !== '.flags';
}

/**
 * Whether a file is a flags module in one of its formats: a module, e.g.
 * `shop.flags.ts`, or a flags file, e.g. `shop.flags`. A flags file and a
 * module of the same name must not be in one directory.
 */
function isFlagsFormat(name: string): boolean {
  return isFlagsModuleName(name) || isFlagsFileName(name);
}

/**
 * Whether the scan keeps a file: a flags module in one of its formats, or a
 * file which can be a source module, e.g. `flags/sources/shop.ts`.
 */
function isScanned(path: string): boolean {
  const name = path.slice(
    Math.max(path.lastIndexOf('/'), path.lastIndexOf(sep)) + 1,
  );
  return isFlagsFormat(name) || isSourceModuleCandidate(path);
}

/**
 * The import of a flags module, without its format: `lib/shop.flags` for
 * `lib/shop.flags.ts` and for `lib/shop.flags`.
 */
function importPathOf(id: string): string {
  return id.replace(/\.flags(\.[^./]+)?$/, '.flags');
}

function idOf(projectDir: string, path: string): string {
  return relative(projectDir, path).split(sep).join('/');
}

/**
 * Calls `visit` for each file below `dir` which the scan keeps (see
 * `isScanned`), and `enter`
 * for each directory, `dir` included. Reads only the directories, and does
 * not follow symbolic links.
 */
export function walk(
  dir: string,
  visit: (path: string) => void,
  enter?: (dir: string) => void,
  accept: (path: string) => boolean = isScanned,
) {
  enter?.(dir);
  let entries: Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (isSkipped(entry.name)) {
      continue;
    }
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(path, visit, enter, accept);
    } else if (entry.isFile() && accept(path)) {
      visit(path);
    }
  }
}

/**
 * Two or more files which are the same flags module, e.g. `shop.flags.ts`
 * and `shop.flags`: the import `./shop.flags` would not be clear. Or two
 * or more source modules with the same name, e.g. `flags/sources/shop.ts`
 * and `src/flags/sources/shop.ts`.
 */
export type FlagsModuleConflict = readonly string[];

/**
 * The error for flags modules with more than one format in one directory.
 */
export class FlagsModuleConflictError extends Error {
  readonly conflicts: readonly FlagsModuleConflict[];

  constructor(conflicts: readonly FlagsModuleConflict[]) {
    super(describeConflicts(conflicts));
    this.name = 'FlagsModuleConflictError';
    this.conflicts = conflicts;
  }
}

/**
 * The message for flags modules with more than one format.
 */
export function describeConflicts(
  conflicts: readonly FlagsModuleConflict[],
): string {
  const modules = conflicts.filter(
    (files) => !isSourceModuleId(files[0] as string),
  );
  const sources = conflicts.filter((files) =>
    isSourceModuleId(files[0] as string),
  );
  const paragraphs: string[] = [];
  if (modules.length > 0) {
    const lines = modules.map((files) => {
      const path = importPathOf(files[0] as string);
      const name = path.slice(path.lastIndexOf('/') + 1);
      return `- ${files.join(' and ')} are the same flags module "./${name}".`;
    });
    paragraphs.push(
      `flags: Keep one file for each flags module. A flags module has one format, e.g. shop.flags.ts or shop.flags, so that the import ./shop.flags is clear.\n${lines.join('\n')}`,
    );
  }
  if (sources.length > 0) {
    const lines = sources.map(
      (files) =>
        `- ${files.join(' and ')} are the same source "${sourceNameOf(files[0] as string)}".`,
    );
    paragraphs.push(
      `flags: Keep one file for each source. The name of the file is the name of the source, in flags/sources or in src/flags/sources.\n${lines.join('\n')}`,
    );
  }
  return paragraphs.join('\n');
}

/**
 * The flags modules, the source modules, and the conflicts among a set of
 * files.
 */
function classify(files: Iterable<string>): {
  modules: string[];
  conflicts: string[][];
} {
  // The files of one flags module, or of one source
  const groups = new Map<string, string[]>();
  const add = (key: string, id: string) => {
    groups.set(key, [...(groups.get(key) ?? []), id]);
  };
  const modules: string[] = [];
  for (const id of files) {
    const name = id.slice(id.lastIndexOf('/') + 1);
    if (isFlagsFormat(name)) {
      add(`module:${importPathOf(id)}`, id);
      modules.push(id);
    } else if (isSourceModuleId(id)) {
      add(`source:${sourceNameOf(id)}`, id);
      modules.push(id);
    }
  }
  const conflicts = [...groups.values()]
    .filter((group) => group.length > 1)
    .map((group) => group.sort())
    .sort((a, b) => ((a[0] as string) < (b[0] as string) ? -1 : 1));
  return { modules: modules.sort(), conflicts };
}

function scan(projectDir: string): Set<string> {
  const files = new Set<string>();
  walk(projectDir, (path) => {
    files.add(idOf(projectDir, path));
  });
  return files;
}

/**
 * Returns the paths of the flags modules of the project (`*.flags.ts`,
 * `*.flags.js`, …) and of its source modules (`flags/sources/<name>.ts` in
 * the project or in `src`), relative to the project and with `/`, in a
 * fixed order. The plugins import both kinds for the manifest.
 * Skips dependencies, the output of builds, hidden directories, declaration
 * files, and symbolic links. It reads no file, only the directories.
 *
 * It is a scan of the files, so it also finds the flags modules which no
 * route imports.
 *
 * Throws a `FlagsModuleConflictError` if a flags module has more than one
 * format in one directory, e.g. `shop.flags.ts` and `shop.flags`, or
 * `shop.flags.ts` and `shop.flags.js`, or if two source modules have the
 * same name, e.g. `flags/sources/shop.ts` and `src/flags/sources/shop.ts`.
 */
export function findFlagsModules(projectDir: string): string[] {
  const { modules, conflicts } = classify(scan(projectDir));
  if (conflicts.length > 0) {
    throw new FlagsModuleConflictError(conflicts);
  }
  return modules;
}

/**
 * Returns the paths of the declaration files of flags files
 * (`*.flags.d.ts`), relative to the project and with `/`, in a fixed order,
 * e.g. to remove the files whose flags file is gone. It skips the same
 * directories as `findFlagsModules`.
 */
export function findFlagsFileDeclarations(projectDir: string): string[] {
  const files: string[] = [];
  walk(
    projectDir,
    (path) => {
      files.push(idOf(projectDir, path));
    },
    undefined,
    (path) => path.endsWith('.flags.d.ts'),
  );
  return files.sort();
}

/**
 * The flags modules of a project, kept up to date with the paths which
 * changed, e.g. from the watcher of a dev server. Only the changed paths
 * are read again, not the whole project.
 */
export interface FlagsModulesIndex {
  /**
   * The paths of the flags modules, as `findFlagsModules` returns them.
   */
  modules(): string[];
  /**
   * The flags modules with more than one format. A dev server shows them as
   * an error, and a build fails (see `findFlagsModules`).
   */
  conflicts(): string[][];
  /**
   * Reads a path of the project again after a change: a file, a directory
   * which is read with all its subdirectories, or a path which is gone.
   * Returns whether the flags modules or their conflicts changed.
   */
  update(path: string): boolean;
}

export function createFlagsModulesIndex(projectDir: string): FlagsModulesIndex {
  const files = scan(projectDir);
  const state = () => JSON.stringify(classify(files));

  function isInProject(id: string): boolean {
    return (
      id !== '' &&
      !id.startsWith('..') &&
      !id.split('/').some((part) => isSkipped(part))
    );
  }

  return {
    modules: () => classify(files).modules,
    conflicts: () => classify(files).conflicts,
    update(path) {
      const id = idOf(projectDir, path);
      if (!isInProject(id)) {
        return false;
      }
      const before = state();
      // The path is gone, or it was replaced: remove it and all below it
      for (const file of files) {
        if (file === id || file.startsWith(`${id}/`)) {
          files.delete(file);
        }
      }
      let stats: ReturnType<typeof statSync> | undefined;
      try {
        stats = statSync(path);
      } catch {
        stats = undefined;
      }
      if (stats?.isDirectory()) {
        walk(path, (file) => {
          files.add(idOf(projectDir, file));
        });
      } else if (stats?.isFile() && isScanned(id)) {
        files.add(id);
      }
      // The same files again are no change
      return state() !== before;
    },
  };
}

/**
 * Watches the flags modules of a project, e.g. for a dev server without a
 * watcher of its own. Calls `onChange` with the new list and the conflicts
 * (see `FlagsModulesIndex.conflicts`) when a flags module is added, renamed
 * or removed. It reads no file: the name of a changed path is enough.
 *
 * It never watches dependencies, the output of builds, or hidden
 * directories, and does not follow symbolic links. Returns the function
 * which stops the watch. The watch does not keep the process alive.
 */
export function watchFlagsModules(
  projectDir: string,
  onChange: (modules: string[], conflicts: string[][]) => void,
  index: FlagsModulesIndex = createFlagsModulesIndex(projectDir),
): () => void {
  // macOS and Windows watch a tree natively. On Linux, a recursive watch
  // would add a watcher to each directory, also in node_modules, so each
  // directory of the project gets its own watcher.
  const recursive =
    process.platform === 'darwin' || process.platform === 'win32';
  const pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const watchers = new Map<string, FSWatcher>();

  const flush = () => {
    timer = undefined;
    let changed = false;
    for (const path of pending) {
      if (index.update(path)) {
        changed = true;
      }
      // A new directory needs its own watcher, without a recursive watch
      if (!recursive) {
        watchNewDirectories(path);
      }
    }
    pending.clear();
    if (changed && !closed) {
      onChange(index.modules(), index.conflicts());
    }
  };

  const schedule = (path: string) => {
    pending.add(path);
    // Many events come together, e.g. from a save or a checkout
    timer ??= setTimeout(flush, 50);
    timer.unref?.();
  };

  const onError = (error: unknown) => {
    console.warn(
      'flags: Could not watch the flags modules. Restart the dev server to see new flags modules.',
      error,
    );
    stop();
  };

  const watchDirectory = (dir: string, options: { recursive: boolean }) => {
    if (watchers.has(dir)) {
      return;
    }
    try {
      const watcher = watch(dir, options, (_event, name) => {
        if (name) {
          schedule(join(dir, name.toString()));
        } else {
          schedule(dir);
        }
      });
      watcher.on('error', onError);
      watcher.unref();
      watchers.set(dir, watcher);
    } catch (error) {
      onError(error);
    }
  };

  const watchNewDirectories = (path: string) => {
    for (const [dir, watcher] of watchers) {
      if (dir !== projectDir && (dir === path || dir.startsWith(path + sep))) {
        try {
          statSync(dir);
        } catch {
          watcher.close();
          watchers.delete(dir);
        }
      }
    }
    try {
      if (
        statSync(path).isDirectory() &&
        !isSkipped(path.slice(path.lastIndexOf(sep) + 1))
      ) {
        walk(
          path,
          () => {},
          (dir) => watchDirectory(dir, { recursive: false }),
        );
      }
    } catch {
      // Gone again
    }
  };

  if (recursive) {
    watchDirectory(projectDir, { recursive: true });
  } else {
    walk(
      projectDir,
      () => {},
      (dir) => watchDirectory(dir, { recursive: false }),
    );
  }

  function stop() {
    closed = true;
    if (timer) {
      clearTimeout(timer);
    }
    for (const watcher of watchers.values()) {
      watcher.close();
    }
    watchers.clear();
  }
  return stop;
}

import {
  closeSync,
  type Dirent,
  type FSWatcher,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  statSync,
  watch,
} from 'node:fs';
import { join, relative, sep } from 'node:path';
import { readDirective } from './directive';

const extensions = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
// Dependencies and the output of builds
const skipped = new Set(['node_modules', 'out', 'build', 'dist', 'coverage']);
// Most modules show in their first bytes that they have no directive
const PREFIX_BYTES = 4096;

/**
 * Whether the scan skips a file or a directory of this name: dependencies,
 * the output of builds, and hidden names, e.g. `.next` and `.git`.
 */
function isSkipped(name: string): boolean {
  return name.startsWith('.') || skipped.has(name);
}

function isSourceFile(name: string): boolean {
  return extensions.test(name) && !name.includes('.d.');
}

/**
 * Whether a file starts with the directive. Reads only the first bytes,
 * unless the directive prologue goes on after them, e.g. after a long
 * license comment.
 */
function hasDirective(path: string): boolean {
  let fd: number;
  try {
    fd = openSync(path, 'r');
  } catch {
    return false;
  }
  try {
    const buffer = Buffer.alloc(PREFIX_BYTES);
    const length = readSync(fd, buffer, 0, PREFIX_BYTES, 0);
    const result = readDirective(buffer.toString('utf8', 0, length));
    if (result !== 'incomplete' || length < PREFIX_BYTES) {
      return result === 'found';
    }
  } finally {
    closeSync(fd);
  }
  try {
    return readDirective(readFileSync(path, 'utf8')) === 'found';
  } catch {
    return false;
  }
}

function idOf(projectDir: string, path: string): string {
  return relative(projectDir, path).split(sep).join('/');
}

/**
 * Calls `visit` for each source file below `dir`, and `enter` for each
 * directory, `dir` included. Does not follow symbolic links.
 */
function walk(
  dir: string,
  visit: (path: string) => void,
  enter?: (dir: string) => void,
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
      walk(path, visit, enter);
    } else if (entry.isFile() && isSourceFile(entry.name)) {
      visit(path);
    }
  }
}

/**
 * Returns the paths of the modules of the project with the `'use flags'`
 * directive, relative to the project and with `/`, in a fixed order. Skips
 * dependencies, the output of builds, hidden directories, declaration
 * files, and symbolic links.
 *
 * It is a scan of the files, so it also finds the flags modules which no
 * route imports.
 */
export function findFlagsModules(projectDir: string): string[] {
  const found: string[] = [];
  walk(projectDir, (path) => {
    if (hasDirective(path)) {
      found.push(idOf(projectDir, path));
    }
  });
  return found.sort();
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
   * Reads a path of the project again after a change: a file, a directory
   * whose files are read, or a path which is gone. Returns whether the list
   * of the flags modules changed.
   */
  update(path: string): boolean;
}

export function createFlagsModulesIndex(projectDir: string): FlagsModulesIndex {
  const modules = new Set(findFlagsModules(projectDir));

  function isInProject(id: string): boolean {
    return (
      id !== '' &&
      !id.startsWith('..') &&
      !id.split('/').some((part) => isSkipped(part))
    );
  }

  return {
    modules: () => [...modules].sort(),
    update(path) {
      const id = idOf(projectDir, path);
      if (!isInProject(id)) {
        return false;
      }
      const before = [...modules].sort().join('\n');
      // The path is gone, or it was replaced: remove it and all below it
      for (const module of modules) {
        if (module === id || module.startsWith(`${id}/`)) {
          modules.delete(module);
        }
      }
      let stats: ReturnType<typeof statSync> | undefined;
      try {
        stats = statSync(path);
      } catch {
        stats = undefined;
      }
      if (!stats) {
        return [...modules].sort().join('\n') !== before;
      }
      if (stats.isDirectory()) {
        walk(path, (file) => {
          if (hasDirective(file)) {
            modules.add(idOf(projectDir, file));
          }
        });
      } else if (
        stats.isFile() &&
        isSourceFile(id.slice(id.lastIndexOf('/') + 1)) &&
        hasDirective(path)
      ) {
        modules.add(id);
      }
      // The same modules again are no change
      return [...modules].sort().join('\n') !== before;
    },
  };
}

/**
 * Watches the flags modules of a project, e.g. for a dev server without a
 * watcher of its own. Calls `onChange` with the new list when a flags
 * module is added or removed, or a module gets or loses the directive.
 * Changes of other files only read the changed file.
 *
 * It never watches dependencies, the output of builds, or hidden
 * directories, and does not follow symbolic links. Returns the function
 * which stops the watch. The watch does not keep the process alive.
 */
export function watchFlagsModules(
  projectDir: string,
  onChange: (modules: string[]) => void,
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
      onChange(index.modules());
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

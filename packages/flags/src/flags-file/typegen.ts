/**
 * The declaration files of the flags files of a project: write them, check
 * them, and resolve their merge conflicts. The command `flags typegen` uses
 * these functions.
 *
 * Projects commit the declaration files (`shop.flags.d.ts`), so that a type
 * check works in a new clone, in CI and for agents, without a dev server or
 * a build. When the content mappers of TypeScript are stable, the files are
 * not necessary any more.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import {
  findFlagsFileDeclarations,
  findFlagsModules,
} from '../lib/find-flags-modules';
import {
  compileFlagsFile,
  declarationFileOf,
  FlagsFileError,
  hasConflictMarkers,
  isGeneratedDeclaration,
} from './compile';
import { isInsideProject, kindOf, replaceFileSafely } from './safe-files';

export interface TypegenOptions {
  /** The directory of the application */
  readonly projectDir: string;
  /**
   * Only compare the files, and write nothing, e.g. in CI. The result lists
   * the files which are not up to date.
   */
  readonly check?: boolean;
}

export interface TypegenResult {
  /** The declaration files which were written, or which are out of date */
  readonly changed: readonly string[];
  /**
   * The declaration files whose flags file is gone, which were removed, or
   * which `check` found
   */
  readonly removed: readonly string[];
  /** The flags files with errors, which have no new declaration file */
  readonly errors: readonly FlagsFileError[];
}

function read(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

function toId(projectDir: string, file: string): string {
  return relative(projectDir, file).split(sep).join('/');
}

/**
 * Writes the declaration file of each flags file of a project, and removes
 * the declaration files which the SDK wrote for flags files which are gone.
 * With `check`, it writes nothing, and only lists the differences.
 *
 * Throws a `FlagsModuleConflictError` if a flags module has two files.
 */
export function generateFlagsFileTypes(options: TypegenOptions): TypegenResult {
  const { projectDir, check = false } = options;
  const changed: string[] = [];
  const removed: string[] = [];
  const errors: FlagsFileError[] = [];

  const flagsFiles = findFlagsModules(projectDir).filter((id) =>
    id.endsWith('.flags'),
  );
  for (const id of flagsFiles) {
    const fileName = join(projectDir, id);
    const text = read(fileName);
    if (text === undefined) {
      continue;
    }
    let declaration: string;
    try {
      ({ declaration } = compileFlagsFile(text, {
        fileName,
        projectDir,
        emit: ['declarations'],
      }));
    } catch (error) {
      if (error instanceof FlagsFileError) {
        errors.push(error);
        continue;
      }
      throw error;
    }
    const file = declarationFileOf(fileName);
    // A symbolic link or another file type stays, and is never followed
    if (kindOf(file) === 'other') {
      continue;
    }
    const existing = read(file);
    if (existing === declaration) {
      continue;
    }
    // A file which the SDK did not write stays
    if (existing !== undefined && !isGeneratedDeclaration(existing)) {
      continue;
    }
    changed.push(toId(projectDir, file));
    if (!check) {
      replaceFileSafely(file, declaration, projectDir);
    }
  }

  const expected = new Set(flagsFiles.map((id) => `${id}.d.ts`));
  for (const id of findFlagsFileDeclarations(projectDir)) {
    if (expected.has(id)) {
      continue;
    }
    const file = join(projectDir, id);
    const existing = read(file);
    if (existing === undefined || !isGeneratedDeclaration(existing)) {
      continue;
    }
    removed.push(id);
    if (!check) {
      rmSync(file, { force: true });
    }
  }

  return { changed, removed, errors };
}

export interface ResolveResult {
  /** The declaration files which were written again and staged */
  readonly resolved: readonly string[];
  /** The declaration files which were removed and staged */
  readonly removed: readonly string[];
  /**
   * The declaration files which still have conflicts, and why, e.g. because
   * their flags file has conflicts too
   */
  readonly blocked: readonly {
    readonly file: string;
    readonly reason: string;
  }[];
}

/**
 * Runs Git. Each path is literal (`--literal-pathspecs`), so that a file name
 * from a merge, e.g. `:(exclude)x.flags.d.ts`, is never a pathspec with
 * magic, which could select other files.
 */
function git(cwd: string, args: string[]): string {
  return execFileSync('git', ['--literal-pathspecs', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_LITERAL_PATHSPECS: '1' },
  });
}

/** The modes of the regular files of Git: a normal file, an executable */
const REGULAR_MODES = new Set(['100644', '100755']);

/**
 * The modes of each unmerged path, from `git ls-files -u`: e.g. 120000 for a
 * symbolic link on one side of the conflict.
 */
function unmergedModes(root: string): Map<string, Set<string>> {
  const modes = new Map<string, Set<string>>();
  for (const entry of git(root, ['ls-files', '-u', '-z']).split('\0')) {
    // <mode> <object> <stage>\t<path>
    const tab = entry.indexOf('\t');
    if (tab === -1) {
      continue;
    }
    const mode = entry.slice(0, entry.indexOf(' '));
    const path = entry.slice(tab + 1);
    modes.set(path, new Set([...(modes.get(path) ?? []), mode]));
  }
  return modes;
}

/**
 * Resolves the merge conflicts of the declaration files of flags files,
 * e.g. after `git merge` or `git rebase` stops. For each declaration file
 * with a conflict, it compiles its flags file again, writes the result and
 * stages it with `git add`. A declaration file stays in conflict when its
 * flags file has a conflict too: resolve the flags file first, then run it
 * again.
 *
 * It changes only the declaration files with a conflict, in the project.
 */
export function resolveFlagsFileTypeConflicts(options: {
  readonly projectDir: string;
}): ResolveResult {
  const { projectDir } = options;
  const root = git(projectDir, ['rev-parse', '--show-toplevel']).trim();
  const modes = unmergedModes(root);
  const unmerged = new Set(modes.keys());

  const resolved: string[] = [];
  const removed: string[] = [];
  const blocked: { file: string; reason: string }[] = [];
  for (const path of [...unmerged].sort()) {
    if (!path.endsWith('.flags.d.ts')) {
      continue;
    }
    const file = join(root, path);
    const id = toId(projectDir, file);
    if (id.startsWith('..') || isAbsolute(id)) {
      continue;
    }
    const flagsPath = path.slice(0, -'.d.ts'.length);
    const fileName = join(root, flagsPath);
    const flagsId = toId(projectDir, fileName);

    // Only regular files: a conflict with a symbolic link or a submodule, or
    // a path through a linked directory, is resolved by hand
    const notRegular = [...(modes.get(path) ?? [])].some(
      (mode) => !REGULAR_MODES.has(mode),
    );
    if (
      notRegular ||
      kindOf(file) === 'other' ||
      kindOf(fileName) === 'other' ||
      !isInsideProject(file, projectDir)
    ) {
      blocked.push({
        file: id,
        reason:
          'It or its flags file is not a regular file in the project, e.g. a symbolic link. Resolve the conflict by hand.',
      });
      continue;
    }

    if (!existsSync(fileName)) {
      // The flags file is gone, so its declaration file goes too
      rmSync(file, { force: true });
      git(root, ['rm', '--quiet', '--cached', '--ignore-unmatch', '--', path]);
      removed.push(id);
      continue;
    }
    const text = readFileSync(fileName, 'utf8');
    if (unmerged.has(flagsPath) || hasConflictMarkers(text)) {
      blocked.push({
        file: id,
        reason: `${flagsId} has a merge conflict. Resolve it, then run the command again.`,
      });
      continue;
    }
    let declaration: string;
    try {
      ({ declaration } = compileFlagsFile(text, {
        fileName,
        projectDir,
        emit: ['declarations'],
      }));
    } catch (error) {
      if (error instanceof FlagsFileError) {
        blocked.push({ file: id, reason: error.message });
        continue;
      }
      throw error;
    }
    // Written also over the conflict markers, which isGeneratedDeclaration
    // can not always tell from a file of the application. Through a rename,
    // never through a link.
    if (!replaceFileSafely(file, declaration, projectDir)) {
      blocked.push({
        file: id,
        reason:
          'It is not a regular file in the project. Resolve the conflict by hand.',
      });
      continue;
    }
    git(root, ['add', '--', path]);
    resolved.push(id);
  }
  return { resolved, removed, blocked };
}

/**
 * File access for the declaration files of flags files, which a merge or a
 * contributor can turn into something other than a regular file, e.g. a
 * symbolic link to a file outside the project. The SDK never writes through
 * such a path.
 */
import {
  lstatSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

/**
 * The kind of a path, without following a symbolic link: `missing`, `file`
 * (a regular file), or `other` (a symbolic link, a directory, …).
 */
export function kindOf(path: string): 'missing' | 'file' | 'other' {
  try {
    return lstatSync(path).isFile() ? 'file' : 'other';
  } catch {
    return 'missing';
  }
}

/**
 * Whether the real directory of a path, with all symbolic links of its
 * ancestors resolved, is in the real directory of the project.
 */
export function isInsideProject(path: string, projectDir: string): boolean {
  let directory: string;
  let project: string;
  try {
    directory = realpathSync(dirname(path));
    project = realpathSync(projectDir);
  } catch {
    return false;
  }
  const between = relative(project, directory);
  return (
    between === '' ||
    (!between.startsWith(`..${sep}`) &&
      between !== '..' &&
      !between.startsWith(sep))
  );
}

/**
 * Writes a file, or replaces a regular file, through a temporary file and a
 * rename, so that it never writes through a symbolic link. Returns `false`,
 * and writes nothing, if the path is not a regular file or is outside the
 * project.
 */
export function replaceFileSafely(
  file: string,
  content: string,
  projectDir: string,
): boolean {
  if (kindOf(file) === 'other' || !isInsideProject(file, projectDir)) {
    return false;
  }
  const temporary = join(
    dirname(file),
    `.flags-${process.pid}-${Math.random().toString(36).slice(2)}.tmp`,
  );
  // wx: the temporary file must be new, also not a link
  writeFileSync(temporary, content, { flag: 'wx' });
  try {
    renameSync(temporary, file);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
  return true;
}

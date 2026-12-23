import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { compileFlagsFile, DECLARATION_HEADER } from './compile';
import {
  generateFlagsFileTypes,
  resolveFlagsFileTypeConflicts,
} from './typegen';

const temporary: string[] = [];

afterAll(() => {
  for (const dir of temporary) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function write(dir: string, files: Record<string, string>): void {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
}

function project(files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'flags-typegen-')));
  temporary.push(dir);
  write(dir, files);
  return dir;
}

const SOURCE =
  'export const provider = { metadata: { name: "test" }, resolveBooleanEvaluation: () => ({ value: true }) };\n';

/** The declaration file which the SDK writes for a flags file */
function declarationOf(dir: string, id: string): string {
  const fileName = join(dir, id);
  return compileFlagsFile(readFileSync(fileName, 'utf8'), {
    emit: ['declarations'],
    fileName,
    projectDir: dir,
  }).declaration;
}

describe('generateFlagsFileTypes', () => {
  it('writes the declaration files, and removes those of flags files which are gone', () => {
    const dir = project({
      'flags/sources/shop.ts': SOURCE,
      'a.flags': 'source shop\nflag a\n',
      'lib/b.flags': 'source shop\nflag b\n',
      'gone.flags.d.ts': `${DECLARATION_HEADER} from gone.flags.\n`,
      'own.flags.d.ts': 'export declare const own: 1;\n',
    });

    const result = generateFlagsFileTypes({ projectDir: dir });

    expect(result).toEqual({
      changed: ['a.flags.d.ts', 'lib/b.flags.d.ts'],
      removed: ['gone.flags.d.ts'],
      errors: [],
    });
    expect(readFileSync(join(dir, 'a.flags.d.ts'), 'utf8')).toBe(
      declarationOf(dir, 'a.flags'),
    );
    expect(existsSync(join(dir, 'gone.flags.d.ts'))).toBe(false);
    // A file which the SDK did not write stays
    expect(existsSync(join(dir, 'own.flags.d.ts'))).toBe(true);

    // A second run changes nothing
    expect(generateFlagsFileTypes({ projectDir: dir })).toEqual({
      changed: [],
      removed: [],
      errors: [],
    });
  });

  it('only lists the differences with check', () => {
    const dir = project({
      'flags/sources/shop.ts': SOURCE,
      'a.flags': 'source shop\nflag a\n',
      'b.flags': 'source shop\nflag b\n',
      'gone.flags.d.ts': `${DECLARATION_HEADER} from gone.flags.\n`,
    });
    generateFlagsFileTypes({ projectDir: dir });
    write(dir, {
      'b.flags': 'source shop\nflag b\nflag c\n',
      'gone.flags.d.ts': `${DECLARATION_HEADER} from gone.flags.\n`,
    });
    const before = readFileSync(join(dir, 'b.flags.d.ts'), 'utf8');

    const result = generateFlagsFileTypes({ projectDir: dir, check: true });

    expect(result).toEqual({
      changed: ['b.flags.d.ts'],
      removed: ['gone.flags.d.ts'],
      errors: [],
    });
    expect(readFileSync(join(dir, 'b.flags.d.ts'), 'utf8')).toBe(before);
    expect(existsSync(join(dir, 'gone.flags.d.ts'))).toBe(true);
  });

  it('gives the errors of the flags files, and writes the others', () => {
    const dir = project({
      'flags/sources/shop.ts': SOURCE,
      'a.flags': 'source shop\nflag a\n',
      'b.flags': 'source shop\nflag b { defaultValue: "on" }\n',
    });

    const result = generateFlagsFileTypes({ projectDir: dir });

    expect(result.changed).toEqual(['a.flags.d.ts']);
    expect(result.errors.map((error) => error.fileName)).toEqual(['b.flags']);
  });
});

describe('resolveFlagsFileTypeConflicts', () => {
  function git(dir: string, ...args: string[]): string {
    return execFileSync('git', args, { cwd: dir, encoding: 'utf8' });
  }

  /** A repository with a commit of the files, on the branch main */
  function repository(files: Record<string, string>): string {
    const dir = project(files);
    git(dir, 'init', '--quiet', '--initial-branch=main');
    git(dir, 'config', 'user.name', 'Test');
    git(dir, 'config', 'user.email', 'test@example.com');
    git(dir, 'config', 'commit.gpgsign', 'false');
    generateFlagsFileTypes({ projectDir: dir });
    git(dir, 'add', '.');
    git(dir, 'commit', '--quiet', '--no-verify', '-m', 'base');
    return dir;
  }

  /** Commits a change of the flags files with their declaration files */
  function commit(dir: string, files: Record<string, string>): void {
    write(dir, files);
    generateFlagsFileTypes({ projectDir: dir });
    git(dir, 'add', '.');
    git(dir, 'commit', '--quiet', '--no-verify', '-m', 'change');
  }

  function merge(dir: string, branch: string): void {
    try {
      git(dir, 'merge', '--quiet', '--no-edit', branch);
    } catch {
      // The merge stops with conflicts
    }
  }

  const BASE = 'source shop\n\nflag a\n\n// The end of the flags of shop\n';

  it('writes the declaration file of a flags file without a conflict again, and stages it', () => {
    const dir = repository({
      'flags/sources/shop.ts': SOURCE,
      'flags/sources/cms.ts': SOURCE,
      'flags/sources/plain.ts': SOURCE,
      'app.flags': BASE,
    });
    // One branch adds a flag of a new source at the end, the other one at
    // the start. The flags file merges, but the numbers of the sources in
    // the declaration file differ.
    git(dir, 'switch', '--quiet', '-c', 'other');
    commit(dir, { 'app.flags': `${BASE}\nflag b {\n  source: "plain"\n}\n` });
    git(dir, 'switch', '--quiet', 'main');
    commit(dir, {
      'app.flags':
        'source shop\n\nflag z {\n  source: "cms"\n}\n\nflag a\n\n// The end of the flags of shop\n',
    });
    merge(dir, 'other');
    expect(git(dir, 'diff', '--name-only', '--diff-filter=U').trim()).toBe(
      'app.flags.d.ts',
    );

    const result = resolveFlagsFileTypeConflicts({ projectDir: dir });

    expect(result).toEqual({
      resolved: ['app.flags.d.ts'],
      removed: [],
      blocked: [],
    });
    expect(readFileSync(join(dir, 'app.flags.d.ts'), 'utf8')).toBe(
      declarationOf(dir, 'app.flags'),
    );
    expect(git(dir, 'diff', '--name-only', '--diff-filter=U')).toBe('');
  });

  it('leaves the conflict when the flags file has a conflict too', () => {
    const dir = repository({
      'flags/sources/shop.ts': SOURCE,
      'app.flags': 'source shop\n\nflag a\n',
    });
    git(dir, 'switch', '--quiet', '-c', 'other');
    commit(dir, { 'app.flags': 'source shop\n\nflag b\n' });
    git(dir, 'switch', '--quiet', 'main');
    commit(dir, { 'app.flags': 'source shop\n\nflag c\n' });
    merge(dir, 'other');

    const result = resolveFlagsFileTypeConflicts({ projectDir: dir });

    expect(result.resolved).toEqual([]);
    expect(result.blocked).toEqual([
      {
        file: 'app.flags.d.ts',
        reason:
          'app.flags has a merge conflict. Resolve it, then run the command again.',
      },
    ]);

    // After the flags file is resolved, the command resolves the rest
    write(dir, { 'app.flags': 'source shop\n\nflag b\nflag c\n' });
    git(dir, 'add', 'app.flags');
    expect(resolveFlagsFileTypeConflicts({ projectDir: dir }).resolved).toEqual(
      ['app.flags.d.ts'],
    );
    expect(git(dir, 'diff', '--name-only', '--diff-filter=U')).toBe('');
  });

  it('takes file names literally, also with the magic of Git pathspecs', () => {
    // A declaration file named like an exclusion pathspec would make
    // git add stage all other changes of the repository
    const name = ':(exclude)evil';
    const dir = repository({
      'flags/sources/shop.ts': SOURCE,
      'flags/sources/cms.ts': SOURCE,
      'flags/sources/plain.ts': SOURCE,
      [`${name}.flags`]: BASE,
    });
    git(dir, 'switch', '--quiet', '-c', 'other');
    commit(dir, {
      [`${name}.flags`]: `${BASE}\nflag b {\n  source: "plain"\n}\n`,
    });
    git(dir, 'switch', '--quiet', 'main');
    commit(dir, {
      [`${name}.flags`]:
        'source shop\n\nflag z {\n  source: "cms"\n}\n\nflag a\n\n// The end of the flags of shop\n',
    });
    merge(dir, 'other');
    // Unrelated changes which must stay out of the index
    write(dir, {
      'private.txt': 'secret',
      'flags/sources/shop.ts': `${SOURCE}// changed\n`,
    });

    const result = resolveFlagsFileTypeConflicts({ projectDir: dir });

    expect(result.resolved).toEqual([`${name}.flags.d.ts`]);
    const staged = git(
      dir,
      '-c',
      'core.quotepath=off',
      'diff',
      '--cached',
      '--name-only',
      '-z',
    )
      .split('\0')
      .filter(Boolean);
    expect(staged).not.toContain('private.txt');
    expect(staged).not.toContain('flags/sources/shop.ts');
    expect(git(dir, 'diff', '--name-only', '--diff-filter=U')).toBe('');
  });

  it('does not write through a symbolic link of a conflict', () => {
    const outside = project({ 'target.txt': 'keep me\n' });
    const target = join(outside, 'target.txt');
    const dir = repository({
      'flags/sources/shop.ts': SOURCE,
      'app.flags': 'source shop\n\nflag a\n',
    });
    // One side turns the declaration file into a link to a file outside
    git(dir, 'switch', '--quiet', '-c', 'other');
    rmSync(join(dir, 'app.flags.d.ts'));
    symlinkSync(target, join(dir, 'app.flags.d.ts'));
    git(dir, 'add', '-A');
    git(dir, 'commit', '--quiet', '--no-verify', '-m', 'link');
    // The other side changes the declaration file
    git(dir, 'switch', '--quiet', 'main');
    write(dir, {
      'app.flags.d.ts': `${declarationOf(dir, 'app.flags')}// changed\n`,
    });
    git(dir, 'commit', '--quiet', '--no-verify', '-am', 'change');
    merge(dir, 'other');
    // Git also keeps one side of the type change as app.flags.d.ts~HEAD
    expect(git(dir, 'diff', '--name-only', '--diff-filter=U')).toContain(
      'app.flags.d.ts\n',
    );

    const result = resolveFlagsFileTypeConflicts({ projectDir: dir });

    expect(result.resolved).toEqual([]);
    expect(result.blocked).toEqual([
      {
        file: 'app.flags.d.ts',
        reason:
          'It or its flags file is not a regular file in the project, e.g. a symbolic link. Resolve the conflict by hand.',
      },
    ]);
    expect(readFileSync(target, 'utf8')).toBe('keep me\n');
  });

  it('removes the declaration file of a flags file which the merge removed', () => {
    const dir = repository({
      'flags/sources/shop.ts': SOURCE,
      'app.flags': 'source shop\n\nflag a\n',
    });
    git(dir, 'switch', '--quiet', '-c', 'other');
    git(dir, 'rm', '--quiet', 'app.flags', 'app.flags.d.ts');
    git(dir, 'commit', '--quiet', '--no-verify', '-m', 'remove');
    git(dir, 'switch', '--quiet', 'main');
    // Only the declaration file changes, e.g. after a new version of the SDK
    write(dir, {
      'app.flags.d.ts': `${declarationOf(dir, 'app.flags')}// changed\n`,
    });
    git(dir, 'commit', '--quiet', '--no-verify', '-am', 'change');
    merge(dir, 'other');
    expect(git(dir, 'diff', '--name-only', '--diff-filter=U').trim()).toBe(
      'app.flags.d.ts',
    );

    const result = resolveFlagsFileTypeConflicts({ projectDir: dir });

    expect(result.removed).toEqual(['app.flags.d.ts']);
    expect(existsSync(join(dir, 'app.flags.d.ts'))).toBe(false);
    expect(git(dir, 'diff', '--name-only', '--diff-filter=U')).toBe('');
  });
});

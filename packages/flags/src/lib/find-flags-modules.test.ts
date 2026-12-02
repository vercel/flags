import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  createFlagsModulesIndex,
  FlagsModuleConflictError,
  findFlagsModules,
  isFlagsModuleName,
  watchFlagsModules,
} from './find-flags-modules';

function project(files: Record<string, string>) {
  // The real path, as the events of the watcher have it on macOS
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'flags-scan-')));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return dir;
}

describe('isFlagsModuleName', () => {
  it.each([
    'shop.flags.ts',
    'shop.flags.tsx',
    'shop.flags.js',
    'shop.flags.jsx',
    'shop.flags.mts',
    'shop.flags.cjs',
  ])('accepts %s', (name) => {
    expect(isFlagsModuleName(name)).toBe(true);
  });

  it.each([
    'flags.ts',
    'shop.ts',
    'shop.flags',
    'shop.d.flags.ts',
    'shop.flags.d.ts',
    'shop.flags.json',
    'shop.flagsx.ts',
  ])('rejects %s', (name) => {
    expect(isFlagsModuleName(name)).toBe(false);
  });
});

describe('findFlagsModules', () => {
  it('finds the flags modules by their name, in a fixed order', () => {
    const dir = project({
      'shop.flags.ts': 'export const a = 1;',
      'src/lib/more.flags.mjs': '',
      'src/page.tsx': 'export default function Page() {}',
      'src/flags.ts': 'export {};',
    });

    expect(findFlagsModules(dir)).toEqual([
      'shop.flags.ts',
      'src/lib/more.flags.mjs',
    ]);
  });

  it('skips dependencies, the output of builds, and hidden directories', () => {
    const dir = project({
      'node_modules/pkg/shop.flags.js': '',
      'packages/a/node_modules/pkg/shop.flags.js': '',
      'dist/shop.flags.js': '',
      '.next/server/shop.flags.js': '',
      'shop.d.flags.ts': '',
    });

    expect(findFlagsModules(dir)).toEqual([]);
  });

  it('does not follow symbolic links, also not in a loop', () => {
    const dir = project({ 'src/shop.flags.ts': '' });
    symlinkSync(dir, join(dir, 'src/loop'));
    symlinkSync(join(dir, 'src/shop.flags.ts'), join(dir, 'src/link.flags.ts'));

    expect(findFlagsModules(dir)).toEqual(['src/shop.flags.ts']);
  });
});

describe('flags modules with two formats', () => {
  it('fail the scan for a module next to a flags file of the same name', () => {
    const dir = project({
      'lib/shop.flags.ts': '',
      'lib/shop.flags': '',
      'lib/cart.flags.ts': '',
      'lib/cart.flags.js': '',
      'other/shop.flags': '',
    });

    expect(() => findFlagsModules(dir)).toThrow(FlagsModuleConflictError);
    expect(() => findFlagsModules(dir)).toThrow(
      [
        'flags: Keep one file for each flags module. A flags module has one format, e.g. shop.flags.ts or shop.flags, so that the import ./shop.flags is clear.',
        '- lib/cart.flags.js and lib/cart.flags.ts are the same flags module "./cart.flags".',
        '- lib/shop.flags and lib/shop.flags.ts are the same flags module "./shop.flags".',
      ].join('\n'),
    );
  });

  it('accept a flags file alone, and the same name in other directories', () => {
    const dir = project({
      'a/shop.flags.ts': '',
      'b/shop.flags.ts': '',
      'c/shop.flags': '',
      'c/shop.d.flags.ts': '',
    });

    // Flags files are not compiled yet, so they are not modules
    expect(findFlagsModules(dir)).toEqual([
      'a/shop.flags.ts',
      'b/shop.flags.ts',
    ]);
  });

  it('are kept by the index, and go away when one file is removed', () => {
    const dir = project({ 'shop.flags.ts': '' });
    const index = createFlagsModulesIndex(dir);

    writeFileSync(join(dir, 'shop.flags'), '');
    expect(index.update(join(dir, 'shop.flags'))).toBe(true);
    expect(index.conflicts()).toEqual([['shop.flags', 'shop.flags.ts']]);

    rmSync(join(dir, 'shop.flags'));
    expect(index.update(join(dir, 'shop.flags'))).toBe(true);
    expect(index.conflicts()).toEqual([]);
    expect(index.modules()).toEqual(['shop.flags.ts']);
  });
});

describe('createFlagsModulesIndex', () => {
  it('reads only the changed paths again', () => {
    const dir = project({
      'shop.flags.ts': '',
      'src/page.ts': 'export {};',
    });
    const index = createFlagsModulesIndex(dir);
    expect(index.modules()).toEqual(['shop.flags.ts']);

    // A new flags module
    writeFileSync(join(dir, 'src/cart.flags.ts'), '');
    expect(index.update(join(dir, 'src/cart.flags.ts'))).toBe(true);
    expect(index.modules()).toEqual(['shop.flags.ts', 'src/cart.flags.ts']);

    // A change of a module is no change of the list
    writeFileSync(join(dir, 'shop.flags.ts'), 'export {};');
    expect(index.update(join(dir, 'shop.flags.ts'))).toBe(false);
    expect(index.update(join(dir, 'src/page.ts'))).toBe(false);

    // A directory with a flags module is removed
    rmSync(join(dir, 'src'), { recursive: true });
    expect(index.update(join(dir, 'src'))).toBe(true);
    expect(index.modules()).toEqual(['shop.flags.ts']);
  });

  it('ignores paths in dependencies and hidden directories', () => {
    const dir = project({ 'node_modules/pkg/shop.flags.js': '' });
    const index = createFlagsModulesIndex(dir);

    expect(index.update(join(dir, 'node_modules/pkg/shop.flags.js'))).toBe(
      false,
    );
    expect(index.update(join(dir, '.next/shop.flags.js'))).toBe(false);
    expect(index.modules()).toEqual([]);
  });
});

describe('watchFlagsModules', () => {
  it('reports a new flags module, but not other changes', async () => {
    const dir = project({ 'src/page.ts': 'export {};' });
    const onChange = vi.fn();
    const stop = watchFlagsModules(dir, onChange);
    try {
      // Other files change, also in node_modules
      mkdirSync(join(dir, 'node_modules/pkg'), { recursive: true });
      writeFileSync(join(dir, 'node_modules/pkg/shop.flags.js'), '');
      writeFileSync(join(dir, 'src/page.ts'), 'export const a = 1;');
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(onChange).not.toHaveBeenCalled();

      mkdirSync(join(dir, 'src/lib'));
      writeFileSync(join(dir, 'src/lib/shop.flags.ts'), '');
      await vi.waitFor(() =>
        expect(onChange).toHaveBeenLastCalledWith(
          ['src/lib/shop.flags.ts'],
          [],
        ),
      );

      rmSync(join(dir, 'src/lib/shop.flags.ts'));
      await vi.waitFor(() => expect(onChange).toHaveBeenLastCalledWith([], []));
    } finally {
      stop();
    }
  });
});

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
  findFlagsModules,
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

describe('findFlagsModules', () => {
  it('finds the modules with the directive, in a fixed order', () => {
    const dir = project({
      'flags.ts': "'use flags';\nexport const a = 1;",
      'src/lib/more-flags.mjs': '"use flags";',
      'src/page.tsx': 'export default function Page() {}',
      'src/strings.ts': "export const text = 'use flags';",
    });

    expect(findFlagsModules(dir)).toEqual([
      'flags.ts',
      'src/lib/more-flags.mjs',
    ]);
  });

  it('skips dependencies, the output of builds, and hidden directories', () => {
    const dir = project({
      'node_modules/pkg/flags.js': "'use flags';",
      'packages/a/node_modules/pkg/flags.js': "'use flags';",
      'dist/flags.js': "'use flags';",
      '.next/server/flags.js': "'use flags';",
      'types.d.ts': "'use flags';",
    });

    expect(findFlagsModules(dir)).toEqual([]);
  });

  it('finds the directive after a long license comment', () => {
    const dir = project({
      'flags.ts': `/*\n${'license text\n'.repeat(1000)}*/\n'use flags';`,
      'big.ts': `export const a = 1;\n${'// filler\n'.repeat(1000)}`,
    });

    expect(findFlagsModules(dir)).toEqual(['flags.ts']);
  });

  it('does not follow symbolic links, also not in a loop', () => {
    const dir = project({ 'src/flags.ts': "'use flags';" });
    symlinkSync(dir, join(dir, 'src/loop'));
    symlinkSync(join(dir, 'src/flags.ts'), join(dir, 'src/link.ts'));

    expect(findFlagsModules(dir)).toEqual(['src/flags.ts']);
  });
});

describe('createFlagsModulesIndex', () => {
  it('reads only the changed paths again', () => {
    const dir = project({
      'flags.ts': "'use flags';",
      'src/page.ts': 'export {};',
    });
    const index = createFlagsModulesIndex(dir);
    expect(index.modules()).toEqual(['flags.ts']);

    // A module gets the directive
    writeFileSync(join(dir, 'src/page.ts'), "'use flags';");
    expect(index.update(join(dir, 'src/page.ts'))).toBe(true);
    expect(index.modules()).toEqual(['flags.ts', 'src/page.ts']);

    // A change without a new flags module
    writeFileSync(join(dir, 'flags.ts'), "'use flags';\nexport {};");
    expect(index.update(join(dir, 'flags.ts'))).toBe(false);

    // A directory with a flags module is removed
    rmSync(join(dir, 'src'), { recursive: true });
    expect(index.update(join(dir, 'src'))).toBe(true);
    expect(index.modules()).toEqual(['flags.ts']);
  });

  it('ignores paths in dependencies and hidden directories', () => {
    const dir = project({ 'node_modules/pkg/flags.js': "'use flags';" });
    const index = createFlagsModulesIndex(dir);

    expect(index.update(join(dir, 'node_modules/pkg/flags.js'))).toBe(false);
    expect(index.update(join(dir, '.next/flags.js'))).toBe(false);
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
      writeFileSync(join(dir, 'node_modules/pkg/flags.js'), "'use flags';");
      writeFileSync(join(dir, 'src/page.ts'), 'export const a = 1;');
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(onChange).not.toHaveBeenCalled();

      mkdirSync(join(dir, 'src/lib'));
      writeFileSync(join(dir, 'src/lib/flags.ts'), "'use flags';");
      await vi.waitFor(() =>
        expect(onChange).toHaveBeenLastCalledWith(['src/lib/flags.ts']),
      );

      rmSync(join(dir, 'src/lib/flags.ts'));
      await vi.waitFor(() => expect(onChange).toHaveBeenLastCalledWith([]));
    } finally {
      stop();
    }
  });
});

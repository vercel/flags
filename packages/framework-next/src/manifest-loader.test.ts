import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import manifestLoader from './manifest-loader';

function project(files: Record<string, string>) {
  const dir = mkdtempSync(join(tmpdir(), 'flags-next-loader-'));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return dir;
}

const marked = 'const modules = /* flags:flags-modules */ [];';

function run(projectDir: string, source: string, modulesFile?: string) {
  const dependencies: string[] = [];
  const code = manifestLoader.call(
    {
      resourcePath: join(
        projectDir,
        'node_modules/@flags-sdk/next/dist/manifest.js',
      ),
      getOptions: () => ({ projectDir, modulesFile }),
      addDependency: (file: string) => dependencies.push(file),
    },
    source,
  );
  return { code, dependencies };
}

describe('manifestLoader', () => {
  it('imports the modules of the list of withFlags', () => {
    const dir = project({
      '.next/cache/flags-modules.json': JSON.stringify({
        modules: ['shop.flags.ts', 'src/lib/more.flags.ts'],
      }),
    });
    const list = join(dir, '.next/cache/flags-modules.json');

    const { code, dependencies } = run(dir, marked, list);

    expect(code).toBe(
      'const modules = [' +
        '{ id: "shop.flags.ts", load: () => import("../../../../shop.flags.ts") }, ' +
        '{ id: "src/lib/more.flags.ts", load: () => import("../../../../src/lib/more.flags.ts") }];',
    );
    // Only the list: a new flags module in next dev changes it
    expect(dependencies).toEqual([list]);
  });

  it('finds the modules itself without the list', () => {
    const dir = project({
      'shop.flags.ts': 'export {};',
      'src/page.tsx': 'export default function Page() {}',
    });

    const { code, dependencies } = run(
      dir,
      marked,
      join(dir, '.next/cache/flags-modules.json'),
    );

    expect(code).toContain('{ id: "shop.flags.ts"');
    expect(code).not.toContain('page.tsx');
    expect(dependencies).toEqual([join(dir, '.next/cache/flags-modules.json')]);
  });

  it('keeps a module without the marker', () => {
    const dir = project({ 'shop.flags.ts': '' });

    expect(run(dir, 'const modules = [];').code).toBe('const modules = [];');
  });

  it('fails with the conflicts of the list', () => {
    const dir = project({
      'list.json': JSON.stringify({
        modules: ['shop.flags.ts'],
        conflicts: [['shop.flags', 'shop.flags.ts']],
      }),
    });

    expect(() => run(dir, marked, join(dir, 'list.json'))).toThrow(
      'shop.flags and shop.flags.ts are the same flags module "./shop.flags".',
    );
  });
});

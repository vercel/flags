import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import flagsFileLoader from './flags-file-loader';

function project(files: Record<string, string>) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'flags-next-file-')));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return dir;
}

function run(projectDir: string, file: string, target?: 'server' | 'browser') {
  const dependencies: string[] = [];
  const contextDependencies: string[] = [];
  const warnings: Error[] = [];
  const resourcePath = join(projectDir, file);
  const code = flagsFileLoader.call(
    {
      resourcePath,
      getOptions: () => ({ projectDir, target }),
      addDependency: (path: string) => dependencies.push(path),
      addContextDependency: (path: string) => contextDependencies.push(path),
      emitWarning: (warning: Error) => warnings.push(warning),
    },
    readFileSync(resourcePath, 'utf8'),
  );
  return { code, dependencies, contextDependencies, warnings };
}

describe('flagsFileLoader', () => {
  it('compiles a flags file, and writes its declaration file', () => {
    const dir = project({
      'flags/sources/shop.ts':
        'export const provider = { metadata: { name: "test" }, resolveBooleanEvaluation: () => ({ value: true }) };',
      'app/shop.flags':
        'source shop\n\nflag banner {\n  options: [true]\n  defaultValue: false\n}\n',
    });

    const { code, dependencies, contextDependencies, warnings } = run(
      dir,
      'app/shop.flags',
    );

    expect(code).toContain(
      `import * as source_0 from "../flags/sources/shop.ts";`,
    );
    expect(code).toContain('export const banner = flag({ key: "banner"');
    expect(dependencies).toEqual([join(dir, 'flags/sources/shop.ts')]);
    expect(contextDependencies).toEqual([join(dir, 'flags/sources')]);
    expect(warnings.map((warning) => warning.message)).toEqual([
      expect.stringContaining(
        '"defaultValue" is not one of the options of "banner".',
      ),
    ]);
    expect(readFileSync(join(dir, 'app/shop.flags.d.ts'), 'utf8')).toContain(
      'export declare const banner: FlagOfSource<typeof source_0, boolean, "banner">;',
    );
  });

  it('compiles stubs without imports for the browser', () => {
    const dir = project({
      'flags/sources/shop.ts':
        'export const provider = { metadata: { name: "test" }, resolveBooleanEvaluation: () => ({ value: true }) };',
      'app/shop.flags': 'source shop\n\nflag banner\n',
    });

    const { code, dependencies } = run(dir, 'app/shop.flags', 'browser');

    expect(code).not.toContain('import');
    expect(code).toContain(
      'export const banner = /* @__PURE__ */ stub({ key: "banner", type: "boolean" });',
    );
    // A change of the source module can change the errors of the file
    expect(dependencies).toEqual([join(dir, 'flags/sources/shop.ts')]);
  });

  it('throws the errors of the file', () => {
    const dir = project({ 'shop.flags': 'source missing\n\nflag a\n' });

    expect(() => run(dir, 'shop.flags')).toThrow(
      'shop.flags:1:8 - error: The source "missing" needs a source module',
    );
  });
});

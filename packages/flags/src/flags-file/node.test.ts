import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { load } from '../register-hooks';
import { findProjectDirectory } from './compile';
import { compileForNode, moduleFormatOf } from './node';

const temporary: string[] = [];

afterAll(() => {
  for (const dir of temporary) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function project(files: Record<string, string>): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'flags-node-')));
  temporary.push(dir);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return dir;
}

const SOURCE = 'export const adapter = { decide: () => true };\n';
const FLAGS = 'source shop\n\nflag a\n';

describe('findProjectDirectory', () => {
  it('finds the nearest directory with a package.json', () => {
    const dir = project({ 'package.json': '{}', 'src/lib/app.flags': FLAGS });
    expect(findProjectDirectory(join(dir, 'src/lib/app.flags'))).toBe(dir);
  });
});

describe('moduleFormatOf', () => {
  it('is an ES module in a package with "type": "module", else CommonJS', () => {
    const esm = project({ 'package.json': '{"type":"module"}', 'a.flags': '' });
    const cjs = project({
      'package.json': '{"type":"commonjs"}',
      'a.flags': '',
    });
    const none = project({ 'package.json': '{}', 'a.flags': '' });

    expect(moduleFormatOf(join(esm, 'a.flags'))).toBe('module');
    expect(moduleFormatOf(join(cjs, 'a.flags'))).toBe('commonjs');
    expect(moduleFormatOf(join(none, 'a.flags'))).toBe('commonjs');
  });
});

describe('compileForNode', () => {
  it('compiles the flags file, and writes its declaration file', () => {
    const dir = project({
      'package.json': '{}',
      'flags/sources/shop.ts': SOURCE,
      'app.flags': FLAGS,
    });

    const code = compileForNode(join(dir, 'app.flags'), 'commonjs');

    expect(code).toContain('exports.a = flag(');
    expect(readFileSync(join(dir, 'app.flags.d.ts'), 'utf8')).toContain(
      'export declare const a: FlagOfSource<typeof source_0, boolean>;',
    );
  });
});

describe('the load hook of flags/register', () => {
  it('gives a flags file in the format of its package', async () => {
    const esm = project({
      'package.json': '{"type":"module"}',
      'flags/sources/shop.ts': SOURCE,
      'app.flags': FLAGS,
    });
    const cjs = project({
      'package.json': '{}',
      'flags/sources/shop.ts': SOURCE,
      'app.flags': FLAGS,
    });
    const nextLoad = vi.fn();

    const fromEsm = await load(
      `${pathToFileURL(join(esm, 'app.flags')).href}?t=1`,
      {},
      nextLoad,
    );
    const fromCjs = await load(
      pathToFileURL(join(cjs, 'app.flags')).href,
      {},
      nextLoad,
    );

    expect(fromEsm).toMatchObject({ format: 'module', shortCircuit: true });
    expect(fromEsm.source).toContain('export const a = flag(');
    expect(fromCjs).toMatchObject({ format: 'commonjs', shortCircuit: true });
    expect(fromCjs.source).toContain('exports.a = flag(');
    expect(nextLoad).not.toHaveBeenCalled();
  });

  it('leaves other modules to the next hook', async () => {
    const nextLoad = vi.fn(async () => ({ format: 'module', source: '' }));
    await load('file:///app/page.ts', { format: 'module' }, nextLoad);
    await load('node:fs', {}, nextLoad);
    expect(nextLoad).toHaveBeenCalledTimes(2);
  });
});

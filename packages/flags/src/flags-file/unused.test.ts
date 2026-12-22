import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { checkUnusedFlags } from './unused';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

const flag = 'source shop\nflag banner {\n  defaultValue: false\n}\n';
function project(files: Record<string, string>) {
  const root = mkdtempSync(join(tmpdir(), 'flags-unused-'));
  roots.push(root);
  for (const [file, text] of Object.entries(files)) {
    const path = join(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  return root;
}

it('matches the original export and file even without typegen', () => {
  const root = project({
    'shop.flags':
      flag + flag.slice(flag.indexOf('flag ')).replace('banner', 'sale'),
    'other.flags': flag,
    'src/page.tsx':
      "import { banner as show } from '../shop.flags'; const view = <p/>;",
  });
  expect(checkUnusedFlags(root)).toEqual([
    'other.flags:2: unused flag "banner"',
    'shop.flags:5: unused flag "sale"',
  ]);
});

it('resolves paths from tsconfig and does not execute application code', () => {
  const root = project({
    'src/shop.flags': flag,
    'tsconfig.json': JSON.stringify({
      compilerOptions: { paths: { '#/*': ['./src/*'] } },
    }),
    'page.ts': "import { banner } from '#/shop.flags'; throw new Error();",
  });
  expect(checkUnusedFlags(root)).toEqual([]);
});

it('ignores discovery, type imports, tests, generated files and comments', () => {
  const use = "import { banner } from './shop.flags';";
  const root = project({
    'shop.flags': flag,
    'registry.ts':
      "import * as flags from './shop.flags'; export const all = {...flags};",
    'types.ts': "import type { banner } from './shop.flags';",
    'mixed.ts': "import { type banner } from './shop.flags';",
    'shop.flags.d.ts': use,
    'comments.js': `// ${use}`,
    'page.test.ts': use,
    'test/page.ts': "import { banner } from '../shop.flags';",
    'dist/main.js': "import { banner } from '../shop.flags';",
  });
  expect(checkUnusedFlags(root)).toEqual([
    'shop.flags:2: unused flag "banner"',
  ]);
  expect(readFileSync(join(root, 'shop.flags.d.ts'), 'utf8')).toBe(use);
});

it('reports exceptions when an export gains a consumer or disappears', () => {
  const root = project({ 'shop.flags': flag });
  const ignore = ['shop.flags#banner'];
  expect(checkUnusedFlags(root, ignore)).toEqual([]);
  writeFileSync(
    join(root, 'main.mjs'),
    "import { banner } from './shop.flags';",
  );
  const stale = ['Remove obsolete flag exception: shop.flags#banner'];
  expect(checkUnusedFlags(root, ignore)).toEqual(stale);
  rmSync(join(root, 'shop.flags'));
  expect(checkUnusedFlags(root, ignore)).toEqual(stale);
});

it('reports invalid declarations instead of silently dropping a flag', () => {
  const root = project({ 'shop.flags': 'source shop\nflag banner {' });
  expect(checkUnusedFlags(root).join('\n')).toContain('shop.flags:');
});

it('skips unrelated syntax and reports the path of malformed consumers', () => {
  const root = project({
    'shop.flags': flag,
    'vendor.js': 'invalid syntax; pattern.flags;',
    'bad.ts': "import { banner } from './shop.flags'; const =",
  });
  const issues = checkUnusedFlags(root);
  expect(issues).toHaveLength(1);
  expect(issues[0]).toContain('bad.ts:');
});

it('handles a directory without flags', () => {
  expect(checkUnusedFlags(project({}))).toEqual([]);
});

const appFiles = {
  'app/src/shop.flags': flag,
  'app/page.js': "import { banner } from '#/shop.flags';",
};

function aliasConfig(path: string) {
  return JSON.stringify({ compilerOptions: { paths: { '#/*': [path] } } });
}

it('prefers a local jsconfig over a parent tsconfig', () => {
  const root = project({
    ...appFiles,
    'tsconfig.json': '{}',
    'app/jsconfig.json': aliasConfig('./src/*'),
  });
  expect(checkUnusedFlags(join(root, 'app'))).toEqual([]);
});

it('prefers tsconfig when both configs are in the same directory', () => {
  const root = project({
    ...appFiles,
    'app/tsconfig.json': aliasConfig('./src/*'),
    'app/jsconfig.json': '{}',
  });
  expect(checkUnusedFlags(join(root, 'app'))).toEqual([]);
});

it('uses a parent tsconfig when the application has no config', () => {
  const root = project({
    ...appFiles,
    'tsconfig.json': aliasConfig('./app/src/*'),
  });
  expect(checkUnusedFlags(join(root, 'app'))).toEqual([]);
});

// Run after building flags, with TypeScript 7.1 tsc on PATH.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cwd = mkdtempSync(join(tmpdir(), 'flags-mapper-'));
try {
  mkdirSync(join(cwd, 'node_modules'));
  symlinkSync(import.meta.dirname, join(cwd, 'node_modules/flags'), 'junction');
  mkdirSync(join(cwd, 'flags/sources'), { recursive: true });
  writeFileSync(join(cwd, 'flags/sources/shop.ts'), 'export {};');
  writeFileSync(
    join(cwd, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: { skipLibCheck: true },
      contentMappers: [{ package: 'flags', extensions: ['.flags'] }],
    }),
  );
  writeFileSync(join(cwd, 'shop.flags'), 'source shop\nflag sale {}');
  writeFileSync(
    join(cwd, 'index.ts'),
    `
    import {sale} from './shop.flags';
    const key: 'sale' = sale.key;
    // @ts-expect-error The key must retain its literal type.
    const wrong: 'other' = sale.key;
  `,
  );
  execFileSync('tsc', ['--noEmit', '--runExternalCode'], {
    cwd,
    stdio: 'inherit',
  });
  writeFileSync(join(cwd, 'package.json'), '{"type":"module"}');
  execFileSync(
    'tsc',
    ['--noEmit', '--runExternalCode', '--module', 'NodeNext'],
    {
      cwd,
      stdio: 'inherit',
    },
  );
  assert.equal(existsSync(join(cwd, 'shop.flags.d.ts')), false);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}

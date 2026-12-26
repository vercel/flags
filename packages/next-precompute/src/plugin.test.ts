import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PHASE_PRODUCTION_BUILD } from 'next/constants.js';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { withPrecompute } from './plugin';
import { checkedRewrites } from './routes';

let dir: string;
function write(path: string, body: string) {
  writeFileSync(join(dir, path), body);
}
function proxy(matcher: unknown[], entry = 'withPrecomputed()') {
  write(
    'src/proxy.ts',
    `import {withPrecomputed} from '@flags-sdk/next-precompute';
export const config={matcher:${JSON.stringify(matcher)}};
export default ${entry};`,
  );
}
function build() {
  return withPrecompute({}, { dir })(PHASE_PRODUCTION_BUILD, {
    defaultConfig: {},
  });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'next-precompute-'));
  const path = 'src/app/(site)/pricing/[=pricing]';
  mkdirSync(join(dir, path), { recursive: true });
  write(`${path}/page.tsx`, '');
  write(
    `${path}/precompute.ts`,
    `
    export async function variants(){ return [{offer:true}] as const; }
    export default function resolve(request: Request){throw new Error('request only');}
  `,
  );
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

it('discovers src/app and route groups without calling the resolver', async () => {
  proxy(['/pricing', '/pricing/:pricing']);
  const config = await build();
  expect(config).toHaveProperty('turbopack.resolveAlias');
  expect(readFileSync(join(dir, 'precompute-env.d.ts'), 'utf8')).toContain(
    './src/app/(site)/pricing/[=pricing]/precompute',
  );
});

it('requires a wrapper and unconditional matchers for public and internal paths', async () => {
  await expect(build()).rejects.toThrow(/proxy.ts/);
  proxy(['/pricing', '/pricing/:pricing'], 'other()');
  await expect(build()).rejects.toThrow(/withPrecomputed/);
  proxy(['/pricing/:pricing']);
  await expect(build()).rejects.toThrow(/'\/pricing'/);
  proxy([
    '/pricing',
    { source: '/pricing/:pricing', has: [{ type: 'header', key: 'x-test' }] },
  ]);
  await expect(build()).rejects.toThrow('/pricing/:pricing');
});

it('rejects config rewrites into an internal segment', async () => {
  for (const destination of ['/pricing/flg~1~0', '/pricing/:value']) {
    const checked = checkedRewrites(
      async () => [{ source: '/old', destination }],
      { '/pricing': ['pricing', '[=pricing]'] },
    );
    await expect(checked()).rejects.toThrow(/precompute:/);
  }
});

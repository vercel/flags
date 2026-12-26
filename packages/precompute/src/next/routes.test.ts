import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NextConfig } from 'next';
import { afterEach, expect, it } from 'vitest';
import { withPrecomputedRoutes } from './plugin';
import { checkedRewrites, precomputedRoutes } from './routes';

const guard = '/:path*/flg~:code/:rest*';
const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function app({
  root = 'banner',
  matcher = `'/', '/pricing', '/checkout', '${guard}', '/customer/:path*'`,
  wrapper = 'withPrecomputed',
} = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'flags-items-'));
  dirs.push(dir);
  for (const route of [
    '[=root]',
    '[=root]/(shop)/pricing/[=pricing]',
    '[=root]/checkout/[=checkout]',
    'regions/[countryCode]',
  ]) {
    const path = join(dir, 'src/app', route);
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'page.tsx'), '');
  }
  writeFileSync(
    join(dir, 'src/proxy.ts'),
    `
    import {withPrecomputed} from '@flags-sdk/precompute/next';
    import {registry} from './groups';
    export const config = {matcher:[${matcher}]};
    export default ${wrapper}(registry, handler);
  `,
  );
  writeFileSync(
    join(dir, 'src/groups.ts'),
    `
    import {definePrecomputed} from '@flags-sdk/precompute';
    throw new Error('must not execute this module');
    export const registry=definePrecomputed({
      root: { ${root}: banner },
      pricing: { discount: sale, yearly: item(sale, { ignoreOverrides: true }) },
      checkout: { discount: another },
    });
  `,
  );
  return dir;
}

it('removes marked segments and route groups, permits sibling keys and extra matchers', async () => {
  expect(await precomputedRoutes(app(), {})).toEqual({
    '/': ['[=root]'],
    '/pricing': ['[=root]', 'pricing', '[=pricing]'],
    '/checkout': ['[=root]', 'checkout', '[=checkout]'],
  });
});

it('reports duplicate item keys with the conflicting route before running any application code', async () => {
  await expect(
    precomputedRoutes(app({ root: 'discount' }), {}),
  ).rejects.toThrow(/\[=root\].*discount.*already defined in "root"/);
});

it('requires the guard in dev and at build time even if all public paths match', async () => {
  const dir = app({ matcher: "'/', '/pricing', '/checkout'" });
  const configure = withPrecomputedRoutes({}, { dir });
  for (const phase of ['phase-development-server', 'phase-production-build']) {
    await expect(configure(phase, { defaultConfig: {} })).rejects.toThrow(
      guard,
    );
  }
});

it('checks the resolved config and preserves the app environment without mutating it', async () => {
  const config: NextConfig = {
    env: { SITE: 'store' },
    rewrites: async () => [{ source: '/sale', destination: '/flg~1~0' }],
  };
  const configure = withPrecomputedRoutes(async () => config, { dir: app() });
  const result = await configure('phase-production-build', {
    defaultConfig: {},
  });
  expect(result.env?.SITE).toBe('store');
  expect(JSON.parse(result.env!.FLAGS_PRECOMPUTED_ROUTES!)['/pricing']).toEqual(
    ['[=root]', 'pricing', '[=pricing]'],
  );
  expect(config.env).toEqual({ SITE: 'store' });
  await expect(result.rewrites!()).rejects.toThrow('Only withPrecomputed');
});

it('does not count a conditional matcher or an unrelated wrapper', async () => {
  const matcher = `'/', '/checkout', '${guard}', {source:'/pricing', has:[{type:'cookie',key:'x'}]}`;
  await expect(precomputedRoutes(app({ matcher }), {})).rejects.toThrow(
    "'/pricing' (app/[=root]/pricing/[=pricing])",
  );
  await expect(
    precomputedRoutes(app({ wrapper: 'other' }), {}),
  ).rejects.toThrow('withPrecomputed');
});

it('checks rewrites after Proxy and keeps unrelated rules', async () => {
  const routes = { '/offers': ['offers', '[=prices]'] };
  const allowed = {
    beforeFiles: [{ source: '/news/:path*', destination: '/archive/:path*' }],
  };
  expect(await checkedRewrites(async () => allowed, routes)()).toEqual(allowed);
  for (const destination of ['/offers/flg~1~1', '/offers/:variant']) {
    const rules = checkedRewrites(
      async () => [{ source: '/campaign/:variant', destination }],
      routes,
    );
    await expect(rules()).rejects.toThrow(/rewrite/);
  }
});

import { expect, it, vi } from 'vitest';
import { buildCatalog, type Definition } from './build-catalog';
import { code, indexes, type Resolver, readValues } from './catalog';
import { resolveRoute } from './resolve';

function definitions() {
  return new Map<string, Definition>([
    [
      'root',
      {
        parents: [],
        resolverNeedsParent: false,
        variants: () => [{ authenticated: true }, { authenticated: false }],
      },
    ],
    [
      'pricing',
      {
        parents: ['root'],
        resolverNeedsParent: true,
        variants: async ({ authenticated }) => {
          if (authenticated) {
            return [{ offer: 'none' }];
          }
          return [{ offer: 'trial' }, { offer: 'discount' }, { offer: 'none' }];
        },
      },
    ],
  ]);
}

function loader(resolve: Resolver) {
  return async () => ({ default: resolve });
}

it('counts allowed paths before build filtering and shares codes across parents', async () => {
  const catalog = await buildCatalog(definitions(), 4);
  const pricing = catalog.pricing!;
  expect(Array.from(indexes(pricing, { '=root': code(0) }))).toEqual([0]);
  expect(Array.from(indexes(pricing, { '=root': code(1) }))).toEqual([1, 2, 0]);
  expect(() => indexes(pricing, {})).toThrow(/parent params/);
  await expect(buildCatalog(definitions(), 3)).rejects.toThrow(/limit of 3/);
});

it('rejects a valid child code under the wrong parent at selection and render time', async () => {
  const catalog = await buildCatalog(definitions(), 4);
  const request = new Request('https://example.com/pricing');
  const trial = { '=pricing': code(1) };
  expect(readValues(catalog, { ...trial, '=root': code(0) })).toBeUndefined();
  expect(readValues(catalog, { ...trial, '=root': code(1) })).toEqual({
    authenticated: false,
    offer: 'trial',
  });
  const loaders = {
    root: loader(() => ({ authenticated: true })),
    pricing: loader(() => ({ offer: 'trial' })),
  };
  await expect(
    resolveRoute(catalog, loaders, ['root', 'pricing'], request),
  ).rejects.toThrow(/pricing.*parent/);
});

it('passes valid ancestors to third-level declarations and resolvers, even when the immediate parent code is shared', async () => {
  const defs = definitions();
  const variants = vi.fn(({ authenticated, offer }) => [
    { badge: authenticated ? 'member' : offer },
  ]);
  defs.set('details', {
    parents: ['root', 'pricing'],
    resolverNeedsParent: true,
    variants,
  });
  const catalog = await buildCatalog(defs, 4);
  expect(variants).toHaveBeenCalledTimes(4);
  const params = await resolveRoute(
    catalog,
    {
      root: loader(() => ({ authenticated: false })),
      pricing: loader(() => ({ offer: 'none' })),
      details: loader((_request, { authenticated, offer }) => ({
        badge: authenticated ? 'member' : offer,
      })),
    },
    [...defs.keys()],
    new Request('https://example.com'),
  );
  expect(readValues(catalog, params)).toEqual({
    authenticated: false,
    offer: 'none',
    badge: 'none',
  });
  expect(readValues(catalog, { ...params, '=root': code(0) })).toBeUndefined();
});

it('starts independent resolvers without waiting for earlier segments', async () => {
  const defs = definitions();
  defs.set('pricing', {
    parents: ['root'],
    resolverNeedsParent: false,
    variants: () => [{ market: 'US' }, { market: 'DE' }],
  });
  await expect(buildCatalog(defs, 3)).rejects.toThrow(/limit of 3/);
  const catalog = await buildCatalog(defs, 4);
  const started: string[] = [];
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  const path = resolveRoute(
    catalog,
    {
      root: loader(async () => {
        await ready;
        started.push('root');
        return { authenticated: true };
      }),
      pricing: loader(() => {
        started.push('pricing');
        release();
        return { market: 'DE' };
      }),
    },
    ['root', 'pricing'],
    new Request('https://example.com'),
  );
  await expect(path).resolves.toEqual({
    '=root': code(0),
    '=pricing': code(1),
  });
  expect(started).toEqual(['pricing', 'root']);
});

it('rejects empty lists and shadowed keys even when only one parent triggers them', async () => {
  const defs = definitions();
  const pricing = defs.get('pricing')!;
  pricing.variants = ({ authenticated }) =>
    authenticated ? [{ offer: 'none' }] : [];
  await expect(buildCatalog(defs, 4)).rejects.toThrow(/non-empty/);
  pricing.variants = ({ authenticated }) =>
    authenticated ? [{ offer: 'none' }] : [{ authenticated: false }];
  await expect(buildCatalog(defs, 4)).rejects.toThrow(/both root and pricing/);
});

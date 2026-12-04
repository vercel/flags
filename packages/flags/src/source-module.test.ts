import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import * as pages from './__fixtures__/flags/sources/pages';
import * as plain from './__fixtures__/flags/sources/plain';
import { evaluate } from './evaluate';
import { flag } from './flag';
import type { Flag, FlagOfSource, FlagWithInput } from './flag-types';
import { createManifest, validateFlagsManifest } from './manifest';
import { runtime } from './runtime';
import { defineSource } from './source';

// The framework gives no request: each flag gets it from the runtime
vi.mock('next/headers', () => ({
  headers: vi.fn(() => {
    throw new Error('headers() must not be called');
  }),
  cookies: vi.fn(() => {
    throw new Error('cookies() must not be called');
  }),
}));

function requestWith(headers: Record<string, string> = {}) {
  return new Request('https://shop.example/', { headers });
}

describe('flag with a source module', () => {
  it('evaluates the flag with the exports of the module', async () => {
    const banner = flag({ key: 'banner', source: pages, type: 'string' });
    const other = flag({ key: 'other', source: plain, type: 'string' });

    await runtime.onInvoke(requestWith(), async () => {
      await expect(banner({ input: { slug: 'shoes' } })).resolves.toBe(
        'banner:shoes',
      );
      await expect(other()).resolves.toBe('plain:other');
    });
  });

  it('gives all flags of a module one source, also for a copy of the namespace', async () => {
    const a = flag({ key: 'a', source: pages });
    const b = flag({ key: 'b', source: { ...pages } });

    expect(a.source).toBe(b.source);
    expect(a.source?.provider).toBe(pages.provider);
    expect(a.source?.getEvaluationContext).toBe(pages.getEvaluationContext);
  });

  it('calls getEvaluationContext one time for the flags of the module', async () => {
    const getEvaluationContext = vi.fn(() => ({ slug: 'home' }));
    const module = { provider: plain.provider, getEvaluationContext };
    const a = flag({ key: 'a', source: module });
    const b = flag({ key: 'b', source: { ...module } });

    await runtime.onInvoke(requestWith(), () => evaluate([a, b]));

    expect(getEvaluationContext).toHaveBeenCalledTimes(1);
  });

  it('takes the namespace of a CommonJS source module, with the exports in default', async () => {
    // As Node.js gives it to an ES module, e.g. for a source module which
    // tsx compiles to CommonJS
    const commonJs = { default: { ...pages }, 'module.exports': { ...pages } };
    const a = flag({ key: 'a', source: pages, type: 'string' });
    const b = flag({
      key: 'b',
      source: commonJs as unknown as typeof pages,
      type: 'string',
    });

    expect(b.source).toBe(a.source);
    await runtime.onInvoke(requestWith(), async () => {
      await expect(b({ input: { slug: 'shoes' } })).resolves.toBe('b:shoes');
    });
  });

  it('throws if the provider of the module is not a provider', () => {
    expect(() =>
      // @ts-expect-error not a provider
      flag({ key: 'a', source: { provider: 'vercel' } }),
    ).toThrow(
      'flags: The export "provider" of a source module must be an OpenFeature provider, e.g. export const provider = new VercelProvider();',
    );
  });

  it('gives FlagOfSource the type of flag({ source })', () => {
    const banner = flag({
      key: 'banner',
      source: pages,
      type: 'string',
      defaultValue: 'off',
    });
    const other = flag({
      key: 'other',
      source: plain,
      type: 'string',
      defaultValue: 'x',
    });
    expectTypeOf<FlagOfSource<typeof pages, string>>().toEqualTypeOf(banner);
    expectTypeOf<FlagOfSource<typeof plain, string>>().toEqualTypeOf<
      Flag<string, any, undefined>
    >();
    expectTypeOf(other).toMatchTypeOf<Flag<string, any, undefined>>();
  });

  it('gives FlagOfSource no input for a getEvaluationContext without a parameter', () => {
    const module = { ...plain, getEvaluationContext: () => ({ id: 'x' }) };
    const f = flag({
      key: 'f',
      source: module,
      type: 'string',
      defaultValue: 'x',
    });
    expectTypeOf<FlagOfSource<typeof module, string>>().toEqualTypeOf(f);
    expectTypeOf<FlagOfSource<typeof module, string>>().toEqualTypeOf<
      Flag<string, { id: string }, undefined>
    >();
    const check = () => {
      // @ts-expect-error a flag without an input takes none
      f({ input: 123 });
    };
    expect(check).toBeTypeOf('function');
  });

  it('infers the types from the module', () => {
    const banner = flag({
      key: 'banner',
      source: pages,
      type: 'string',
      defaultValue: 'off',
    });
    expectTypeOf(banner).toEqualTypeOf<
      FlagWithInput<string, { slug: string }, { slug: string }>
    >();
    const check = () => {
      // @ts-expect-error the input is required
      banner();
    };
    expect(check).toBeTypeOf('function');
  });
});

describe('the manifest with source modules', () => {
  const banner = flag({
    key: 'banner',
    source: pages,
    type: 'string',
    defaultValue: 'off',
  });
  const other = flag({
    key: 'other',
    source: plain,
    type: 'string',
    defaultValue: 'x',
  });
  const inline = flag<boolean>({ key: 'inline', decide: () => true });

  it('names the sources by their files, and the source of each flag', () => {
    const manifest = createManifest([
      { id: 'shop.flags.ts', exports: { banner, other, inline } },
      { id: 'flags/sources/pages.ts', exports: { ...pages } },
      { id: 'src/flags/sources/plain.ts', exports: { ...plain } },
    ]);

    expect(manifest.sources).toEqual({
      pages: { module: 'flags/sources/pages.ts' },
      plain: { module: 'src/flags/sources/plain.ts' },
    });
    expect(manifest.definitions.banner?.source).toBe('pages');
    expect(manifest.definitions.other?.source).toBe('plain');
    expect(manifest.definitions.inline).not.toHaveProperty('source');
    expect(validateFlagsManifest(manifest)).toBe(manifest);
  });

  it('takes a CommonJS source module, with the exports in default', () => {
    const manifest = createManifest([
      { id: 'shop.flags.ts', exports: { banner } },
      {
        id: 'flags/sources/pages.ts',
        exports: { default: { ...pages }, 'module.exports': { ...pages } },
      },
    ]);
    expect(manifest.definitions.banner?.source).toBe('pages');
  });

  it('lists a source module which no flag uses', () => {
    const manifest = createManifest([
      { id: 'flags/sources/pages.ts', exports: { ...pages } },
    ]);
    expect(manifest.sources).toEqual({
      pages: { module: 'flags/sources/pages.ts' },
    });
  });

  it('gives no source name for a source of defineSource', () => {
    const source = defineSource({ provider: plain.provider });
    const f = flag({ key: 'f', source });
    const manifest = createManifest([
      { id: 'shop.flags.ts', exports: { f } },
      { id: 'flags/sources/plain.ts', exports: { ...plain } },
    ]);
    expect(manifest.definitions.f).not.toHaveProperty('source');
  });

  it('throws for other exports of a source module', () => {
    expect(() =>
      createManifest([
        {
          id: 'flags/sources/pages.ts',
          exports: { ...pages, default: pages.provider },
        },
      ]),
    ).toThrow(
      'flags: Export "default" of flags/sources/pages.ts is not allowed. A source module exports only provider and getEvaluationContext.',
    );
  });

  it('throws for a source module without a provider', () => {
    expect(() =>
      createManifest([
        {
          id: 'flags/sources/pages.ts',
          exports: { getEvaluationContext: pages.getEvaluationContext },
        },
      ]),
    ).toThrow(
      'flags: The source module flags/sources/pages.ts must export its OpenFeature provider, e.g. export const provider = new VercelProvider();',
    );
  });

  it('throws for two source modules with the same exports', () => {
    // E.g. two modules which export the same shared provider, without
    // getEvaluationContext: one source, which the manifest can not name
    expect(() =>
      createManifest([
        { id: 'flags/sources/marketing.ts', exports: { ...plain } },
        { id: 'flags/sources/shop.ts', exports: { ...plain } },
      ]),
    ).toThrow(
      'flags: flags/sources/marketing.ts and flags/sources/shop.ts have the same exports, so they are one source, and the manifest can not tell which flags belong to "marketing" and which to "shop". Keep one of them, or give each its own exports, e.g. its own getEvaluationContext.',
    );
  });

  it('takes two source modules with the same provider and different contexts', () => {
    const manifest = createManifest([
      {
        id: 'flags/sources/marketing.ts',
        exports: { ...plain, getEvaluationContext: () => ({ team: 'm' }) },
      },
      {
        id: 'flags/sources/shop.ts',
        exports: { ...plain, getEvaluationContext: () => ({ team: 's' }) },
      },
    ]);
    expect(Object.keys(manifest.sources)).toEqual(['marketing', 'shop']);
  });

  it('throws for two source modules with the same name', () => {
    expect(() =>
      createManifest([
        { id: 'flags/sources/pages.ts', exports: { ...pages } },
        { id: 'src/flags/sources/pages.ts', exports: { ...pages } },
      ]),
    ).toThrow(
      'flags: flags/sources/pages.ts and src/flags/sources/pages.ts are the same source "pages". Keep one of them.',
    );
  });
});

describe('the origin in the manifest', () => {
  const origin = { provider: 'vercel', projectId: 'prj_1' };
  const withOrigin = { ...plain, origin };

  it('is in the entry of the source, and a flag with another origin has its own', () => {
    const a = flag({ key: 'a', source: withOrigin, type: 'string' });
    const b = flag({
      key: 'b',
      source: withOrigin,
      type: 'string',
      origin: 'https://flags.example/b',
    });

    const manifest = createManifest([
      { id: 'shop.flags.ts', exports: { a, b } },
      { id: 'flags/sources/plain.ts', exports: withOrigin },
    ]);

    expect(manifest.sources.plain).toEqual({
      module: 'flags/sources/plain.ts',
      origin,
    });
    expect(manifest.definitions.a).not.toHaveProperty('origin');
    expect(manifest.definitions.b?.origin).toBe('https://flags.example/b');
    expect(validateFlagsManifest(manifest)).toBe(manifest);
  });

  it('is in each definition for an origin of each flag', () => {
    const byKey = {
      ...plain,
      origin: (key: string) => `https://flags.example/${key}`,
    };
    const a = flag({ key: 'a', source: byKey, type: 'string' });

    const manifest = createManifest([
      { id: 'shop.flags.ts', exports: { a } },
      { id: 'flags/sources/plain.ts', exports: byKey },
    ]);

    expect(manifest.sources.plain).toEqual({
      module: 'flags/sources/plain.ts',
    });
    expect(manifest.definitions.a?.origin).toBe('https://flags.example/a');
  });

  it('is not in the manifest for a flag of an adapter', () => {
    const adapterFlag = flag<boolean>({
      key: 'adapter-flag',
      adapter: {
        decide: () => true,
        origin: { provider: 'vercel', sdkKey: 'vf_server_secret' },
      },
    });

    const manifest = createManifest([
      { id: 'shop.flags.ts', exports: { adapterFlag } },
    ]);

    expect(manifest.definitions['adapter-flag']).not.toHaveProperty('origin');
  });

  it('is checked by validateFlagsManifest', () => {
    expect(() =>
      validateFlagsManifest({
        version: 1,
        sources: { plain: { module: 'flags/sources/plain.ts', origin: 1 } },
        definitions: {},
      }),
    ).toThrow(
      'flags: The flags manifest is not valid: the origin of source "plain" must be a string or an object.',
    );
  });
});

describe('validateFlagsManifest with sources', () => {
  const definition = {
    declaredInCode: true,
    declarations: [{ module: 'shop.flags.ts', export: 'banner' }],
  };

  it('accepts a flag with a known source', () => {
    expect(() =>
      validateFlagsManifest({
        version: 1,
        sources: { pages: { module: 'flags/sources/pages.ts' } },
        definitions: { banner: { ...definition, source: 'pages' } },
      }),
    ).not.toThrow();
  });

  it('rejects a flag with a source which is not known', () => {
    expect(() =>
      validateFlagsManifest({
        version: 1,
        sources: {},
        definitions: { banner: { ...definition, source: 'pages' } },
      }),
    ).toThrow(
      'flags: The flags manifest is not valid: flag "banner" refers to a source which is not known.',
    );
  });

  it('rejects a source without a module', () => {
    expect(() =>
      validateFlagsManifest({
        version: 1,
        sources: { pages: {} },
        definitions: {},
      }),
    ).toThrow(
      'flags: The flags manifest is not valid: source "pages" has no module.',
    );
  });
});

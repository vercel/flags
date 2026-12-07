import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { evaluate, getEvaluatedFlagValues } from './evaluate';
import { flag } from './flag';
import { encryptOverrides } from './lib/crypto';
import { createManifest } from './manifest';
import { precompute } from './precompute';
import { runtime } from './runtime';
import { defineSource, type Source } from './source';
import type { Adapter } from './types';

// The framework gives no request: each flag gets it from the runtime
vi.mock('next/headers', () => ({
  headers: vi.fn(() => {
    throw new Error('headers() must not be called');
  }),
  cookies: vi.fn(() => {
    throw new Error('cookies() must not be called');
  }),
}));

const secret = 'yuhyxaVI0Zue85SguKlMIUQojvJyBPzm95fFYvOa4Rc';

type Context = { user: { id: string } };

function requestWith(headers: Record<string, string> = {}) {
  return new Request('https://shop.example/', { headers });
}

/** An adapter which returns the value of `values` for the key */
function adapterWith(
  values: Record<string, unknown>,
  extra: Partial<Adapter<any, Context>> = {},
): Adapter<any, Context> {
  return {
    decide: vi.fn(({ key }) => values[key]),
    ...extra,
  };
}

/** A source which reads the user from the `user-id` cookie */
function userSource(adapter: Adapter<any, Context>) {
  const getEvaluationContext = vi.fn(
    ({ request }): Context => ({
      user: { id: request.cookies.get('user-id')?.value ?? 'anonymous' },
    }),
  );
  return {
    source: defineSource({ adapter, getEvaluationContext }),
    getEvaluationContext,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('defineSource', () => {
  it('returns a frozen source with the adapter and getEvaluationContext', () => {
    const adapter = adapterWith({});
    const getEvaluationContext = () => ({ user: { id: '1' } });
    const source = defineSource({ adapter, getEvaluationContext });

    expect(source.adapter).toBe(adapter);
    expect(source.getEvaluationContext).toBe(getEvaluationContext);
    expect(Object.isFrozen(source)).toBe(true);
  });

  it('calls an adapter factory one time', () => {
    const adapter = adapterWith({});
    const factory = vi.fn(() => adapter);
    const source = defineSource({ adapter: factory });

    expect(factory).toHaveBeenCalledTimes(1);
    expect(source.adapter).toBe(adapter);
  });

  it('throws without options or without an adapter with decide', () => {
    // @ts-expect-error no options
    expect(() => defineSource()).toThrow(
      'flags: defineSource() needs an options object.',
    );
    // @ts-expect-error no adapter
    expect(() => defineSource({})).toThrow('flags: A source needs an adapter.');
    expect(() =>
      // @ts-expect-error an adapter without decide
      defineSource({ adapter: {} }),
    ).toThrow('flags: The adapter of a source must have a "decide" method.');
  });

  it('throws if getEvaluationContext is not a function', () => {
    expect(() =>
      defineSource({
        adapter: adapterWith({}),
        // @ts-expect-error not a function
        getEvaluationContext: {},
      }),
    ).toThrow('flags: getEvaluationContext of a source must be a function.');
  });
});

describe('flag with a source', () => {
  it('evaluates the flag with the adapter and the evaluation context', async () => {
    const adapter = adapterWith({ banner: true });
    const { source } = userSource(adapter);
    const banner = flag({ key: 'banner', source });

    const value = await runtime.onInvoke(
      requestWith({ cookie: 'user-id=u1' }),
      () => banner(),
    );

    expect(value).toBe(true);
    expect(adapter.decide).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'banner',
        entities: { user: { id: 'u1' } },
      }),
    );
  });

  it('gives getEvaluationContext the request', async () => {
    const getEvaluationContext = vi.fn(() => undefined);
    const source = defineSource({
      adapter: adapterWith({ a: true }),
      getEvaluationContext,
    });
    const a = flag({ key: 'a', source });

    await runtime.onInvoke(requestWith({ host: 'shop.example' }), () => a());

    const [params] = getEvaluationContext.mock.calls[0] as unknown as [
      { request: { headers: Headers; url: URL } },
    ];
    expect(params.request.headers.get('host')).toBe('shop.example');
    expect(params.request.url?.href).toBe('https://shop.example/');
  });

  it('calls getEvaluationContext one time for each request and source', async () => {
    const { source, getEvaluationContext } = userSource(
      adapterWith({ a: 'A', b: 'B' }),
    );
    const a = flag({ key: 'a', source });
    const b = flag({ key: 'b', source });

    await runtime.onInvoke(requestWith(), async () => {
      await Promise.all([a(), b(), a()]);
    });
    expect(getEvaluationContext).toHaveBeenCalledTimes(1);

    await runtime.onInvoke(requestWith(), () => a());
    expect(getEvaluationContext).toHaveBeenCalledTimes(2);
  });

  it('gives each source its own evaluation context', async () => {
    const adapter = adapterWith({ a: 'A', b: 'B' });
    const first = defineSource({
      adapter,
      getEvaluationContext: () => ({ user: { id: 'first' } }),
    });
    const second = defineSource({
      adapter,
      getEvaluationContext: () => ({ user: { id: 'second' } }),
    });
    const a = flag({ key: 'a', source: first });
    const b = flag({ key: 'b', source: second });

    await runtime.onInvoke(requestWith(), () => Promise.all([a(), b()]));

    expect(adapter.decide).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'a',
        entities: { user: { id: 'first' } },
      }),
    );
    expect(adapter.decide).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'b',
        entities: { user: { id: 'second' } },
      }),
    );
  });

  it('gives the adapter no entities without getEvaluationContext', async () => {
    const adapter = adapterWith({ a: true });
    const a = flag({ key: 'a', source: defineSource({ adapter }) });

    await runtime.onInvoke(requestWith(), () => a());

    expect(adapter.decide).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'a', entities: undefined }),
    );
  });

  it('returns the defaultValue when getEvaluationContext throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const adapter = adapterWith({ a: true });
    const source = defineSource({
      adapter,
      getEvaluationContext: () => {
        throw new Error('no user');
      },
    });
    const a = flag({ key: 'a', source, defaultValue: false });
    const b = flag({ key: 'b', source });

    await runtime.onInvoke(requestWith(), async () => {
      await expect(a()).resolves.toBe(false);
      await expect(b()).rejects.toThrow('no user');
    });
    expect(adapter.decide).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('applies an override when getEvaluationContext throws', async () => {
    vi.stubEnv('FLAGS_SECRET', secret);
    const source = defineSource({
      adapter: adapterWith({ a: false }),
      getEvaluationContext: () => {
        throw new Error('no user');
      },
    });
    const a = flag({ key: 'a', source });
    const overrides = await encryptOverrides({ a: true }, secret);

    const value = await runtime.onInvoke(
      requestWith({ cookie: `flag-overrides=${overrides}` }),
      () => a(),
    );

    expect(value).toBe(true);
  });

  it('lets decide of the flag replace the adapter of the source', async () => {
    const adapter = adapterWith({ a: 'adapter' });
    const { source } = userSource(adapter);
    const a = flag<string, Context>({
      key: 'a',
      source,
      decide: ({ entities }) => `decide for ${entities?.user.id}`,
    });

    const value = await runtime.onInvoke(
      requestWith({ cookie: 'user-id=u2' }),
      () => a(),
    );

    expect(value).toBe('decide for u2');
    expect(adapter.decide).not.toHaveBeenCalled();
  });

  it('applies an override without calling the adapter', async () => {
    vi.stubEnv('FLAGS_SECRET', secret);
    const adapter = adapterWith({ a: false });
    const { source } = userSource(adapter);
    const a = flag({ key: 'a', source });
    const overrides = await encryptOverrides({ a: true }, secret);

    const value = await runtime.onInvoke(
      requestWith({ cookie: `flag-overrides=${overrides}` }),
      () => a(),
    );

    expect(value).toBe(true);
    expect(adapter.decide).not.toHaveBeenCalled();
  });

  it('reports an override to the adapter with the evaluation context', async () => {
    vi.stubEnv('FLAGS_SECRET', secret);
    const experimental_reportOverride = vi.fn();
    const { source } = userSource(
      adapterWith({ a: false }, { experimental_reportOverride }),
    );
    const a = flag({ key: 'a', source });
    const overrides = await encryptOverrides({ a: true }, secret);

    await runtime.onInvoke(
      requestWith({ cookie: `flag-overrides=${overrides}; user-id=u3` }),
      () => a(),
    );

    expect(experimental_reportOverride).toHaveBeenCalledWith({
      key: 'a',
      value: true,
      entities: { user: { id: 'u3' } },
    });
  });

  it('uses the entities of run() instead of the source', async () => {
    const adapter = adapterWith({ a: true });
    const { source, getEvaluationContext } = userSource(adapter);
    const a = flag({ key: 'a', source });

    await runtime.onInvoke(requestWith(), () =>
      a.run({ identify: { user: { id: 'given' } } }),
    );

    expect(getEvaluationContext).not.toHaveBeenCalled();
    expect(adapter.decide).toHaveBeenCalledWith(
      expect.objectContaining({ entities: { user: { id: 'given' } } }),
    );
  });

  it('exposes the source and the origin of its adapter', () => {
    const { source } = userSource(
      adapterWith({}, { origin: 'https://flags.example/a' }),
    );
    const a = flag({ key: 'a', source });

    expect(a.source).toBe(source);
    expect(a.adapter).toBe(source.adapter);
    expect(a.origin).toBe('https://flags.example/a');
    expect(a.identify).toBeUndefined();
  });

  it('works with the request of the Pages Router', async () => {
    const adapter = adapterWith({ a: 'A' });
    const { source } = userSource(adapter);
    const a = flag({ key: 'a', source });

    await expect(a(requestWith({ cookie: 'user-id=u4' }))).resolves.toBe('A');
    expect(adapter.decide).toHaveBeenCalledWith(
      expect.objectContaining({ entities: { user: { id: 'u4' } } }),
    );
  });

  it('throws if the source is not a source', () => {
    expect(() =>
      // @ts-expect-error not a source: no adapter
      flag({ key: 'a', source: { getEvaluationContext: () => undefined } }),
    ).toThrow(
      `flags: The source of flag "a" is not a source. Pass a source module, e.g. import * as shop from './flags/sources/shop', or a source of defineSource().`,
    );
  });

  it('throws if the flag also has an adapter or identify', () => {
    const { source } = userSource(adapterWith({}));
    const message =
      'flags: Flag "a" has a source, so it can not also have an adapter or identify. The source gives both.';

    expect(() =>
      // @ts-expect-error a source and an adapter
      flag({ key: 'a', source, adapter: adapterWith({}) }),
    ).toThrow(message);
    expect(() =>
      // @ts-expect-error a source and identify
      flag({ key: 'a', source, identify: () => ({ user: { id: '1' } }) }),
    ).toThrow(message);
  });
});

describe('evaluate with sources', () => {
  it('calls bulkDecide one time for the flags of a source, without an adapterId', async () => {
    const bulkDecide = vi.fn(() => ({ a: 'A', b: 'B' }));
    const adapter = adapterWith({}, { bulkDecide });
    const { source, getEvaluationContext } = userSource(adapter);
    const a = flag({ key: 'a', source });
    const b = flag({ key: 'b', source });

    const values = await runtime.onInvoke(
      requestWith({ cookie: 'user-id=u5' }),
      () => evaluate([a, b]),
    );

    expect(values).toEqual(['A', 'B']);
    expect(bulkDecide).toHaveBeenCalledTimes(1);
    expect(bulkDecide).toHaveBeenCalledWith(
      expect.objectContaining({
        flags: [
          { key: 'a', defaultValue: undefined },
          { key: 'b', defaultValue: undefined },
        ],
        entities: { user: { id: 'u5' } },
      }),
    );
    expect(getEvaluationContext).toHaveBeenCalledTimes(1);
    expect(adapter.decide).not.toHaveBeenCalled();
  });

  it('returns the defaultValues when getEvaluationContext throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bulkDecide = vi.fn(() => ({ a: 'A', b: 'B' }));
    const source = defineSource({
      adapter: adapterWith({}, { bulkDecide }),
      getEvaluationContext: (): Context => {
        throw new Error('no user');
      },
    });
    const a = flag({ key: 'a', source, defaultValue: 'default a' });
    const b = flag({ key: 'b', source, defaultValue: 'default b' });

    const values = await runtime.onInvoke(requestWith(), () =>
      evaluate([a, b]),
    );

    expect(values).toEqual(['default a', 'default b']);
    expect(bulkDecide).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('makes one batch for each source', async () => {
    const bulkDecide = vi.fn(() => ({ a: 'A', b: 'B' }));
    const adapter = adapterWith({}, { bulkDecide });
    const a = flag({ key: 'a', source: defineSource({ adapter }) });
    const b = flag({ key: 'b', source: defineSource({ adapter }) });

    await runtime.onInvoke(requestWith(), () => evaluate([a, b]));

    expect(bulkDecide).toHaveBeenCalledTimes(2);
  });

  it('shares the values and the evaluation context with single calls', async () => {
    const bulkDecide = vi.fn(() => ({ a: 'A', b: 'B' }));
    const adapter = adapterWith({ a: 'single' }, { bulkDecide });
    const { source, getEvaluationContext } = userSource(adapter);
    const a = flag({ key: 'a', source });
    const b = flag({ key: 'b', source });

    await runtime.onInvoke(requestWith(), async () => {
      await expect(a()).resolves.toBe('single');
      await expect(evaluate([a, b])).resolves.toEqual(['single', 'B']);
      await expect(getEvaluatedFlagValues()).resolves.toEqual({
        a: 'single',
        b: 'B',
      });
    });

    expect(getEvaluationContext).toHaveBeenCalledTimes(1);
    expect(bulkDecide).toHaveBeenCalledWith(
      expect.objectContaining({
        flags: [{ key: 'b', defaultValue: undefined }],
      }),
    );
  });

  it('precomputes the flags of a source', async () => {
    vi.stubEnv('FLAGS_SECRET', secret);
    const { source } = userSource(adapterWith({ a: true, b: 'x' }));
    const a = flag({ key: 'a', source, options: [false, true] });
    const b = flag({ key: 'b', source, options: ['x', 'y'] });

    const code = await runtime.onInvoke(requestWith(), () =>
      precompute([a, b]),
    );

    await expect(a(code, [a, b])).resolves.toBe(true);
    await expect(b(code, [a, b])).resolves.toBe('x');
  });
});

describe('the manifest', () => {
  it('throws if a flags module exports a source', () => {
    const { source } = userSource(adapterWith({}));

    expect(() =>
      createManifest([{ id: 'shop.flags.ts', exports: { source } }]),
    ).toThrow(
      'flags: Export "source" of shop.flags.ts is a source. A flags module exports only flags, so put the source into flags/sources/<name>.ts and import it.',
    );
  });

  it('describes a flag with a source', () => {
    const { source } = userSource(adapterWith({}));
    const banner = flag({
      key: 'banner',
      source,
      defaultValue: false,
      description: 'Shows the banner',
    });

    const manifest = createManifest([
      { id: 'shop.flags.ts', exports: { banner } },
    ]);

    expect(manifest.definitions.banner).toMatchObject({
      type: 'boolean',
      defaultValue: false,
      description: 'Shows the banner',
    });
  });
});

describe('types', () => {
  it('infers the evaluation context from getEvaluationContext', () => {
    const source = defineSource({
      adapter: adapterWith({}),
      getEvaluationContext: () => ({ user: { id: '1' } }),
    });
    expectTypeOf(source).toEqualTypeOf<Source<{ user: { id: string } }>>();
  });

  it('gives a generic adapter factory the evaluation context', () => {
    function genericAdapter<V, E>(): Adapter<V, E> {
      return { decide: () => undefined as V };
    }
    const source = defineSource({
      adapter: genericAdapter,
      getEvaluationContext: () => ({ team: 't1' }),
    });
    expectTypeOf(source).toEqualTypeOf<Source<{ team: string }>>();
  });

  it('rejects an adapter for another evaluation context', () => {
    const adapter: Adapter<boolean, { team: string }> = {
      decide: () => true,
    };
    defineSource({
      // @ts-expect-error the adapter needs a team
      adapter,
      getEvaluationContext: () => ({ user: '1' }),
    });
  });

  it('gives decide of the flag the evaluation context of the source', () => {
    const { source } = userSource(adapterWith({}));
    flag({
      key: 'a',
      source,
      decide: ({ entities }) => {
        expectTypeOf(entities).toEqualTypeOf<Context | undefined>();
        return true;
      },
    });
  });
});

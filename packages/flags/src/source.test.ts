import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  providerOf,
  providerWith,
  type TestProvider,
} from './__fixtures__/provider';
import { FlagEvaluationError } from './errors';
import { evaluate, getEvaluatedFlagValues } from './evaluate';
import { flag, getProviderData } from './flag';
import { encryptOverrides } from './lib/crypto';
import { createManifest } from './manifest';
import { precompute } from './precompute';
import type { Provider } from './provider-types';
import { runtime } from './runtime';
import { defineSource, type Source } from './source';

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

type Context = { targetingKey: string };

function requestWith(headers: Record<string, string> = {}) {
  return new Request('https://shop.example/', { headers });
}

/** A source which reads the user from the `user-id` cookie */
function userSource(provider: Provider) {
  const getEvaluationContext = vi.fn(
    ({ request }): Context => ({
      targetingKey: request.cookies.get('user-id')?.value ?? 'anonymous',
    }),
  );
  return {
    source: defineSource({ provider, getEvaluationContext }),
    getEvaluationContext,
  };
}

function inRequest<T>(fn: () => Promise<T>, headers = {}): Promise<T> {
  return runtime.onInvoke(requestWith(headers), fn);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('defineSource', () => {
  it('returns a frozen source with the provider and getEvaluationContext', () => {
    const provider = providerOf({});
    const getEvaluationContext = () => ({ targetingKey: '1' });
    const source = defineSource({ provider, getEvaluationContext });

    expect(source.provider).toBe(provider);
    expect(source.getEvaluationContext).toBe(getEvaluationContext);
    expect(Object.isFrozen(source)).toBe(true);
  });

  it('throws without options or without an OpenFeature provider', () => {
    // @ts-expect-error no options
    expect(() => defineSource()).toThrow(
      'flags: defineSource() needs an options object.',
    );
    // @ts-expect-error no provider
    expect(() => defineSource({})).toThrow(
      'flags: A source needs an OpenFeature provider, e.g. provider: new VercelProvider().',
    );
    expect(() =>
      // @ts-expect-error a provider without resolveBooleanEvaluation
      defineSource({ provider: { metadata: { name: 'x' } } }),
    ).toThrow(
      'flags: The provider of a source must be an OpenFeature provider of the server, with resolveBooleanEvaluation.',
    );
  });

  it('throws if getEvaluationContext is not a function', () => {
    expect(() =>
      defineSource({
        provider: providerOf({}),
        // @ts-expect-error not a function
        getEvaluationContext: {},
      }),
    ).toThrow('flags: getEvaluationContext of a source must be a function.');
  });
});

describe('flag with a source', () => {
  it('evaluates the flag with the provider and the evaluation context', async () => {
    const provider = providerOf({ banner: true });
    const { source } = userSource(provider);
    const banner = flag({ key: 'banner', source, defaultValue: false });

    await expect(
      inRequest(() => banner(), { cookie: 'user-id=u1' }),
    ).resolves.toBe(true);
    expect(provider.resolveBooleanEvaluation).toHaveBeenCalledWith(
      'banner',
      false,
      { targetingKey: 'u1' },
      expect.objectContaining({ error: expect.any(Function) }),
    );
  });

  it('uses the method of the type of the flag', async () => {
    const resolveStringEvaluation = vi.fn(async () => ({ value: 'blue' }));
    const resolveNumberEvaluation = vi.fn(async () => ({ value: 3 }));
    const resolveObjectEvaluation = vi.fn(async () => ({ value: { a: 1 } }));
    const provider: Provider = {
      metadata: { name: 'typed' },
      resolveBooleanEvaluation: vi.fn(async () => ({ value: true })),
      resolveStringEvaluation,
      resolveNumberEvaluation,
      resolveObjectEvaluation,
    };
    const source = defineSource({ provider });
    const color = flag({ key: 'color', source, type: 'string' });
    const count = flag({ key: 'count', source, type: 'number' });
    const config = flag({ key: 'config', source, type: 'object' });
    const enabled = flag({ key: 'enabled', source });

    const values = await inRequest(() =>
      Promise.all([color(), count(), config(), enabled()]),
    );

    expect(values).toEqual(['blue', 3, { a: 1 }, true]);
    // Without a defaultValue, the provider gets a placeholder of the type
    expect(resolveStringEvaluation).toHaveBeenCalledWith(
      'color',
      '',
      {},
      expect.anything(),
    );
    expect(resolveNumberEvaluation).toHaveBeenCalledWith(
      'count',
      0,
      {},
      expect.anything(),
    );
    expect(resolveObjectEvaluation).toHaveBeenCalledWith(
      'config',
      {},
      {},
      expect.anything(),
    );
  });

  it('evaluates a json flag with the object method, for each JSON value', async () => {
    const resolveObjectEvaluation = vi.fn(
      async (key: string): Promise<{ value: unknown }> => ({
        value: key === 'steps' ? [1, 2] : null,
      }),
    );
    const provider: Provider = {
      metadata: { name: 'json' },
      resolveBooleanEvaluation: vi.fn(async () => ({ value: true })),
      resolveObjectEvaluation,
    };
    const source = defineSource({ provider });
    const limit = flag<number | null>({ key: 'limit', source, type: 'json' });
    const steps = flag<number[]>({ key: 'steps', source, type: 'json' });
    // An object flag does not accept null
    const theme = flag({
      key: 'theme',
      source,
      type: 'object',
      defaultValue: { color: 'red' },
    });
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const values = await inRequest(() =>
      Promise.all([limit(), steps(), theme()]),
    );

    expect(values).toEqual([null, [1, 2], { color: 'red' }]);
    // Without a defaultValue, the placeholder of a json flag is null
    expect(resolveObjectEvaluation).toHaveBeenCalledWith(
      'steps',
      null,
      {},
      expect.anything(),
    );
  });

  it('gives getEvaluationContext the request', async () => {
    const getEvaluationContext = vi.fn(() => undefined);
    const source = defineSource({
      provider: providerOf({ a: true }),
      getEvaluationContext,
    });
    const a = flag({ key: 'a', source });

    await inRequest(() => a(), { host: 'shop.example' });

    const [params] = getEvaluationContext.mock.calls[0] as unknown as [
      { request: { headers: Headers; url: URL } },
    ];
    expect(params.request.headers.get('host')).toBe('shop.example');
    expect(params.request.url?.href).toBe('https://shop.example/');
  });

  it('calls getEvaluationContext one time for each request and source', async () => {
    const { source, getEvaluationContext } = userSource(
      providerOf({ a: true, b: false }),
    );
    const a = flag({ key: 'a', source });
    const b = flag({ key: 'b', source });

    await inRequest(async () => {
      await Promise.all([a(), b(), a()]);
    });
    expect(getEvaluationContext).toHaveBeenCalledTimes(1);

    await inRequest(() => a());
    expect(getEvaluationContext).toHaveBeenCalledTimes(2);
  });

  it('gives each source its own evaluation context', async () => {
    const provider = providerOf({ a: true, b: true });
    const first = defineSource({
      provider,
      getEvaluationContext: () => ({ targetingKey: 'first' }),
    });
    const second = defineSource({
      provider,
      getEvaluationContext: () => ({ targetingKey: 'second' }),
    });
    const a = flag({ key: 'a', source: first });
    const b = flag({ key: 'b', source: second });

    await inRequest(() => Promise.all([a(), b()]));

    expect(provider.resolve).toHaveBeenCalledWith(
      'a',
      false,
      { targetingKey: 'first' },
      expect.anything(),
    );
    expect(provider.resolve).toHaveBeenCalledWith(
      'b',
      false,
      { targetingKey: 'second' },
      expect.anything(),
    );
  });

  it('returns the defaultValue when getEvaluationContext throws', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const provider = providerOf({ a: true, b: true });
    const source = defineSource({
      provider,
      getEvaluationContext: (): Context => {
        throw new Error('no user');
      },
    });
    const a = flag({ key: 'a', source, defaultValue: false });
    const b = flag({ key: 'b', source });

    await inRequest(async () => {
      await expect(a()).resolves.toBe(false);
      await expect(b()).rejects.toThrow('no user');
    });
    expect(provider.resolve).not.toHaveBeenCalled();
  });

  it('applies an override when getEvaluationContext throws', async () => {
    vi.stubEnv('FLAGS_SECRET', secret);
    const source = defineSource({
      provider: providerOf({ a: false }),
      getEvaluationContext: (): Context => {
        throw new Error('no user');
      },
    });
    const a = flag({ key: 'a', source });
    const overrides = await encryptOverrides({ a: true }, secret);

    await expect(
      inRequest(() => a(), { cookie: `flag-overrides=${overrides}` }),
    ).resolves.toBe(true);
  });

  it('lets decide of the flag replace the provider of the source', async () => {
    const provider = providerOf({ a: 'provider' });
    const { source } = userSource(provider);
    const a = flag<string, Context>({
      key: 'a',
      source,
      type: 'string',
      decide: ({ entities }) => `decide for ${entities?.targetingKey}`,
    });

    await expect(inRequest(() => a(), { cookie: 'user-id=u2' })).resolves.toBe(
      'decide for u2',
    );
    expect(provider.resolve).not.toHaveBeenCalled();
  });

  it('applies an override without calling the provider', async () => {
    vi.stubEnv('FLAGS_SECRET', secret);
    const provider = providerOf({ a: false });
    const { source } = userSource(provider);
    const a = flag({ key: 'a', source });
    const overrides = await encryptOverrides({ a: true }, secret);

    await expect(
      inRequest(() => a(), { cookie: `flag-overrides=${overrides}` }),
    ).resolves.toBe(true);
    expect(provider.resolve).not.toHaveBeenCalled();
  });

  it('exposes the source and the type', () => {
    const { source } = userSource(providerOf({}));
    const a = flag({ key: 'a', source, type: 'string' });

    expect(a.source).toBe(source);
    expect(a.type).toBe('string');
  });

  it('works with the request of the Pages Router', async () => {
    const provider = providerOf({ a: true });
    const { source } = userSource(provider);
    const a = flag({ key: 'a', source });

    await expect(a(requestWith({ cookie: 'user-id=u4' }))).resolves.toBe(true);
    expect(provider.resolve).toHaveBeenCalledWith(
      'a',
      false,
      { targetingKey: 'u4' },
      expect.anything(),
    );
  });

  it('throws if the source is not a source', () => {
    expect(() =>
      // @ts-expect-error not a source: no provider
      flag({ key: 'a', source: { getEvaluationContext: () => undefined } }),
    ).toThrow(
      `flags: The source of flag "a" is not a source. Pass a source module, e.g. import * as shop from './flags/sources/shop', or a source of defineSource().`,
    );
  });

  it('throws if the flag also has an adapter or identify', () => {
    const { source } = userSource(providerOf({}));
    const message =
      'flags: Flag "a" has an adapter or identify. The Flags SDK has no adapters';

    expect(() =>
      // @ts-expect-error a source and an adapter
      flag({ key: 'a', source, adapter: { decide: () => true } }),
    ).toThrow(message);
    expect(() =>
      // @ts-expect-error a source and identify
      flag({ key: 'a', source, identify: () => ({ targetingKey: '1' }) }),
    ).toThrow(message);
  });
});

describe('the origin of a source', () => {
  it('is the origin of each flag of the source, unless the flag has its own', () => {
    const source = defineSource({
      provider: providerOf({}),
      origin: 'https://flags.example/shop',
    });
    const a = flag({ key: 'a', source });
    const b = flag({ key: 'b', source, origin: 'https://flags.example/b' });

    expect(a.origin).toBe('https://flags.example/shop');
    expect(b.origin).toBe('https://flags.example/b');
    // Flags Explorer gets it from getProviderData
    expect(getProviderData({ a }).definitions.a?.origin).toBe(
      'https://flags.example/shop',
    );
  });

  it('can be an object, or a function of the key of the flag', () => {
    const vercel = defineSource({
      provider: providerOf({}),
      origin: { provider: 'vercel', projectId: 'prj_1' },
    });
    const byKey = defineSource({
      provider: providerOf({}),
      origin: (key) => `https://flags.example/${key}`,
    });

    expect(flag({ key: 'a', source: vercel }).origin).toEqual({
      provider: 'vercel',
      projectId: 'prj_1',
    });
    expect(flag({ key: 'b', source: byKey }).origin).toBe(
      'https://flags.example/b',
    );
  });

  it('throws for an origin of another type', () => {
    expect(() =>
      // @ts-expect-error a number is not an origin
      defineSource({ provider: providerOf({}), origin: 1 }),
    ).toThrow(
      'flags: The origin of a source must be a string, an object, or a function of the key of a flag.',
    );
  });
});

describe('the type of a flag with a source', () => {
  const source = defineSource({ provider: providerOf({}) });

  it('is boolean without "type", also with a defaultValue of another type', () => {
    expect(() => flag({ key: 'a', source, defaultValue: 'on' })).toThrow(
      'flags: Flag "a" has the type boolean, so its defaultValue must be of that type. A flag with a source and without "type" is a boolean flag. Set "type", e.g. type: "string".',
    );
    expect(() => flag({ key: 'b', source, options: [1, 2] })).toThrow(
      'flags: Flag "b" has the type boolean, so each option must be of that type.',
    );
  });

  it('checks the defaultValue and the options against "type"', () => {
    expect(() =>
      flag({ key: 'a', source, type: 'number', defaultValue: 'x' }),
    ).toThrow(
      'flags: Flag "a" has the type number, so its defaultValue must be of that type.',
    );
    expect(() =>
      flag({
        key: 'b',
        source,
        type: 'string',
        options: ['a', 'b'],
        defaultValue: 'a',
      }),
    ).not.toThrow();
    expect(() =>
      flag({ key: 'c', source, type: 'json', defaultValue: null }),
    ).not.toThrow();
  });

  it('accepts only JSON objects for "object", and each JSON value for "json"', () => {
    for (const value of [null, [1, 2], 'a', 1, false]) {
      expect(() =>
        flag({ key: 'o', source, type: 'object', defaultValue: value }),
      ).toThrow('has the type object');
    }
    for (const value of [null, [1, 2], { a: 1 }, 'a', 1, false]) {
      expect(() =>
        flag({ key: 'j', source, type: 'json', defaultValue: value }),
      ).not.toThrow();
    }
  });
});

describe('errors of the provider', () => {
  it('returns the defaultValue for an error code, and throws without one', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const provider: Provider = {
      metadata: { name: 'failing' },
      resolveBooleanEvaluation: vi.fn(async (_key, defaultValue) => ({
        value: defaultValue,
        reason: 'ERROR',
        errorCode: 'FLAG_NOT_FOUND',
        errorMessage: 'Flag not found',
      })),
    };
    const source = defineSource({ provider });
    const withDefault = flag({ key: 'a', source, defaultValue: true });
    const without = flag({ key: 'b', source });

    await inRequest(async () => {
      await expect(withDefault()).resolves.toBe(true);
      const error = await without().catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(FlagEvaluationError);
      expect(error).toMatchObject({
        flagKey: 'b',
        code: 'FLAG_NOT_FOUND',
        message: 'flags: Could not evaluate flag "b": Flag not found',
      });
    });
  });

  it('fails for a value of another type', async () => {
    const source = defineSource({ provider: providerOf({ a: 'yes' }) });
    const a = flag({ key: 'a', source });

    await expect(inRequest(() => a())).rejects.toMatchObject({
      code: 'TYPE_MISMATCH',
      message:
        'flags: Could not evaluate flag "a": The provider returned "yes", but the flag has the type boolean.',
    });
  });

  it('fails for a type without a method of the provider', async () => {
    const source = defineSource({
      provider: {
        metadata: { name: 'booleans' },
        resolveBooleanEvaluation: async () => ({ value: true }),
      },
    });
    const a = flag({ key: 'a', source, type: 'string' });

    await expect(inRequest(() => a())).rejects.toThrow(
      'The provider "booleans" has no resolveStringEvaluation, so it can not evaluate flags of the type string.',
    );
  });

  it('returns the defaultValue when the provider throws', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const source = defineSource({
      provider: providerWith(() => {
        throw new Error('network');
      }),
    });
    const a = flag({ key: 'a', source, defaultValue: false });

    await expect(inRequest(() => a())).resolves.toBe(false);
  });
});

describe('the initialization of a provider', () => {
  function initializing(initialize: Provider['initialize']): TestProvider {
    return providerOf({ a: true, b: true }, { initialize });
  }

  it('happens one time, shared by concurrent evaluations, with the context', async () => {
    let finish: () => void = () => {};
    const initialize = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const provider = initializing(initialize);
    const { source } = userSource(provider);
    const a = flag({ key: 'a', source });
    const b = flag({ key: 'b', source });

    const values = inRequest(() => Promise.all([a(), b()]), {
      cookie: 'user-id=u5',
    });
    await vi.waitFor(() => expect(initialize).toHaveBeenCalled());
    expect(provider.resolve).not.toHaveBeenCalled();
    finish();

    await expect(values).resolves.toEqual([true, true]);
    await inRequest(() => a());
    expect(initialize).toHaveBeenCalledTimes(1);
    expect(initialize).toHaveBeenCalledWith({ targetingKey: 'u5' });
  });

  it('happens again after a failure', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const initialize = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(undefined);
    const source = defineSource({ provider: initializing(initialize) });
    const a = flag({ key: 'a', source, defaultValue: false });

    await expect(inRequest(() => a())).resolves.toBe(false);
    await expect(inRequest(() => a())).resolves.toBe(true);
    expect(initialize).toHaveBeenCalledTimes(2);
  });

  it('does not happen again after PROVIDER_FATAL', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fatal = Object.assign(new Error('invalid key'), {
      code: 'PROVIDER_FATAL',
    });
    const initialize = vi.fn().mockRejectedValue(fatal);
    const source = defineSource({ provider: initializing(initialize) });
    const a = flag({ key: 'a', source, defaultValue: false });

    await expect(inRequest(() => a())).resolves.toBe(false);
    await expect(inRequest(() => a())).resolves.toBe(false);
    expect(initialize).toHaveBeenCalledTimes(1);
  });
});

describe('evaluate with sources', () => {
  it('evaluates each flag with the provider, with one evaluation context', async () => {
    const provider = providerOf({ a: true, b: false });
    const { source, getEvaluationContext } = userSource(provider);
    const a = flag({ key: 'a', source });
    const b = flag({ key: 'b', source });

    await expect(inRequest(() => evaluate([a, b]))).resolves.toEqual([
      true,
      false,
    ]);
    expect(provider.resolve).toHaveBeenCalledTimes(2);
    expect(getEvaluationContext).toHaveBeenCalledTimes(1);
  });

  it('returns the defaultValues when getEvaluationContext throws', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const provider = providerOf({ a: 'A', b: 'B' });
    const source = defineSource({
      provider,
      getEvaluationContext: (): Context => {
        throw new Error('no user');
      },
    });
    const a = flag({
      key: 'a',
      source,
      type: 'string',
      defaultValue: 'default a',
    });
    const b = flag({
      key: 'b',
      source,
      type: 'string',
      defaultValue: 'default b',
    });

    await expect(inRequest(() => evaluate([a, b]))).resolves.toEqual([
      'default a',
      'default b',
    ]);
    expect(provider.resolve).not.toHaveBeenCalled();
  });

  it('shares the values with single calls', async () => {
    const provider = providerOf({ a: true, b: false });
    const { source } = userSource(provider);
    const a = flag({ key: 'a', source });
    const b = flag({ key: 'b', source });

    await inRequest(async () => {
      await a();
      await expect(evaluate([a, b])).resolves.toEqual([true, false]);
      await expect(getEvaluatedFlagValues()).resolves.toEqual({
        a: true,
        b: false,
      });
    });
    expect(provider.resolve).toHaveBeenCalledTimes(2);
  });

  it('precomputes the flags of a source', async () => {
    vi.stubEnv('FLAGS_SECRET', secret);
    const { source } = userSource(providerOf({ a: true, b: 'x' }));
    const a = flag({ key: 'a', source, options: [false, true] });
    const b = flag({ key: 'b', source, type: 'string', options: ['x', 'y'] });

    const code = await inRequest(() => precompute([a, b]));

    await expect(a(code, [a, b])).resolves.toBe(true);
    await expect(b(code, [a, b])).resolves.toBe('x');
  });
});

describe('the manifest', () => {
  it('throws if a flags module exports a source', () => {
    const { source } = userSource(providerOf({}));

    expect(() =>
      createManifest([{ id: 'shop.flags.ts', exports: { source } }]),
    ).toThrow(
      'flags: Export "source" of shop.flags.ts is a source. A flags module exports only flags, so put the source into flags/sources/<name>.ts and import it.',
    );
  });

  it('describes a flag with a source, with its type', () => {
    const { source } = userSource(providerOf({}));
    const banner = flag({
      key: 'banner',
      source,
      type: 'string',
      description: 'The banner text',
    });

    const manifest = createManifest([
      { id: 'shop.flags.ts', exports: { banner } },
    ]);

    expect(manifest.definitions.banner).toMatchObject({
      type: 'string',
      description: 'The banner text',
    });
  });
});

describe('types', () => {
  it('infers the evaluation context from getEvaluationContext', () => {
    const source = defineSource({
      provider: providerOf({}),
      getEvaluationContext: () => ({ targetingKey: '1' }),
    });
    expectTypeOf(source).toEqualTypeOf<Source<{ targetingKey: string }>>();
  });

  it('takes contexts with undefined values and interfaces, but no functions', () => {
    interface User {
      targetingKey: string;
      plan?: string;
    }
    const provider = providerOf({});
    const withUndefined = defineSource({
      provider,
      getEvaluationContext: () => ({
        id: undefined as string | undefined,
        user: { tags: ['a'], since: new Date(0) },
      }),
    });
    expectTypeOf(withUndefined).toEqualTypeOf<
      Source<{
        id: string | undefined;
        user: { tags: string[]; since: Date };
      }>
    >();
    defineSource({
      provider,
      getEvaluationContext: (): User => ({ targetingKey: '1' }),
    });
    defineSource({
      provider,
      // @ts-expect-error a function is not a value of an evaluation context
      getEvaluationContext: () => ({ track: () => {} }),
    });
    defineSource({
      provider,
      // @ts-expect-error a Map has methods
      getEvaluationContext: () => ({ tags: new Map<string, string>() }),
    });
    const module = {
      provider,
      getEvaluationContext: () => ({ track: () => {} }),
    };
    // @ts-expect-error the same check for a source module
    flag({ key: 'a', source: module });
  });

  it('gives decide of the flag the evaluation context of the source', () => {
    const { source } = userSource(providerOf({}));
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

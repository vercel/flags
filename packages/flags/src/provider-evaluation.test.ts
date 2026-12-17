import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { providerOf } from './__fixtures__/provider';
import { flag } from './flag';
import { encryptOverrides } from './lib/crypto';
import { toOpenFeatureContext } from './provider-evaluation';
import type { EvaluationContext, OpenFeatureContext } from './provider-types';
import { runtime } from './runtime';
import { defineSource } from './source';

vi.mock('next/headers', () => ({
  headers: vi.fn(() => {
    throw new Error('headers() must not be called');
  }),
  cookies: vi.fn(() => {
    throw new Error('cookies() must not be called');
  }),
}));

const secret = 'yuhyxaVI0Zue85SguKlMIUQojvJyBPzm95fFYvOa4Rc';

describe('toOpenFeatureContext', () => {
  it('leaves out undefined values, also in nested objects, and keeps the rest', () => {
    const since = new Date(0);
    expect(
      toOpenFeatureContext({
        targetingKey: 'u1',
        id: undefined,
        user: { plan: undefined, tags: ['a', undefined], since, active: false },
        nothing: null,
      }),
    ).toEqual({
      targetingKey: 'u1',
      user: { tags: ['a', null], since, active: false },
      nothing: null,
    });
  });

  it('gives {} without a context', () => {
    expect(toOpenFeatureContext(undefined)).toEqual({});
    expect(toOpenFeatureContext(null)).toEqual({});
  });

  it('has the type OpenFeatureContext, which fits OpenFeature', () => {
    type Result = {
      id: string | undefined;
      plan?: string;
      user: { tags: (string | undefined)[] };
    };
    expectTypeOf<OpenFeatureContext<Result>>().toEqualTypeOf<
      { user: OpenFeatureContext<{ tags: (string | undefined)[] }> } & {
        id?: string;
        plan?: string;
      }
    >();
    expectTypeOf<
      OpenFeatureContext<{ tags: (string | undefined)[] }>
    >().toMatchTypeOf<{ tags: (string | null)[] }>();
    expectTypeOf<
      OpenFeatureContext<Result>
    >().toMatchTypeOf<EvaluationContext>();
  });
});

describe('the provider of a source', () => {
  it('receives the context without undefined values', async () => {
    const provider = providerOf({ a: true });
    const source = defineSource({
      provider,
      getEvaluationContext: ({ request }) => ({
        targetingKey: request.cookies.get('user-id')?.value,
        plan: 'pro',
      }),
    });
    const a = flag({ key: 'a', source });

    await runtime.onInvoke(new Request('https://shop.example/'), () => a());

    expect(provider.resolve).toHaveBeenCalledWith(
      'a',
      false,
      { plan: 'pro' },
      expect.anything(),
    );
  });

  it('reports no value with config.reportValue false', async () => {
    const calls: unknown[] = [];
    const key = Symbol.for('@vercel/request-context');
    const previous = Reflect.get(globalThis, key);
    Reflect.set(globalThis, key, {
      get: () => ({
        flags: { reportValue: (...args: unknown[]) => calls.push(args) },
      }),
    });
    try {
      const silent = defineSource({
        provider: providerOf({ a: true }, { config: { reportValue: false } }),
      });
      const reporting = defineSource({ provider: providerOf({ b: true }) });
      const a = flag({ key: 'a', source: silent });
      const b = flag({ key: 'b', source: reporting });

      await runtime.onInvoke(new Request('https://shop.example/'), () =>
        Promise.all([a(), b()]),
      );

      expect(calls.map((call) => (call as unknown[])[0])).toEqual(['b']);
    } finally {
      Reflect.set(globalThis, key, previous);
    }
  });

  it.each([
    'experiment',
    'not-in-layer',
  ])('maps a control result for %s once per request', async (reason) => {
    const provider = providerOf({});
    provider.resolve.mockResolvedValue({
      value: 'control',
      flagMetadata: { 'vercel.assignmentReason': reason },
    });
    const postProcess = vi.fn(({ value, flagMetadata }) =>
      flagMetadata['vercel.assignmentReason'] === 'experiment' ? value : null,
    );
    const steps = flag<'control' | 'test' | null>({
      source: defineSource({ provider }),
      key: 'steps',
      type: 'json',
      defaultValue: null,
      providerOptions: { experimental_exposureLogging: false },
      postProcess,
    });
    const values = await runtime.onInvoke(
      new Request('https://shop.example/'),
      () => Promise.all([steps(), steps()]),
    );
    const expected = reason === 'experiment' ? 'control' : null;
    expect(values).toEqual([expected, expected]);
    expect(provider.resolve).toHaveBeenCalledTimes(1);
    expect(postProcess).toHaveBeenCalledTimes(1);
    expect(provider.resolve).toHaveBeenCalledWith(
      'steps',
      null,
      expect.anything(),
      expect.anything(),
      {
        includeResolutionDetails: true,
        experimental_exposureLogging: false,
      },
    );
  });

  it('rejects asynchronous post-processing even for JSON flags', async () => {
    const source = defineSource({ provider: providerOf({ a: true }) });
    const a = flag<boolean>({
      key: 'a',
      source,
      type: 'json',
      defaultValue: false,
      // @ts-expect-error Only synchronous hooks are valid.
      postProcess: async () => true,
    });
    expect(await a(new Request('https://shop.example/'))).toBe(false);
  });

  it('isolates provider options from the context and other flags on the same source', async () => {
    const provider = providerOf({ a: true, b: false });
    const source = defineSource({
      provider,
      getEvaluationContext: () => ({ targetingKey: 'u1' }),
    });
    const providerOptions = { customOption: 'a' };
    const a = flag({ key: 'a', source, providerOptions });
    const b = flag({ key: 'b', source });
    await runtime.onInvoke(new Request('https://shop.example/'), () =>
      Promise.all([a(), b()]),
    );
    expect(provider.resolve).toHaveBeenCalledWith(
      'a',
      expect.anything(),
      { targetingKey: 'u1' },
      expect.anything(),
      providerOptions,
    );
    expect(provider.resolve).toHaveBeenCalledWith(
      'b',
      expect.anything(),
      { targetingKey: 'u1' },
      expect.anything(),
    );
  });

  it('gets an override with experimental_reportOverride, after its initialization', async () => {
    vi.stubEnv('FLAGS_SECRET', secret);
    const order: string[] = [];
    const experimental_reportOverride = vi.fn(() => {
      order.push('report');
    });
    const provider = providerOf(
      { a: false },
      {
        initialize: () => {
          order.push('initialize');
        },
        experimental_reportOverride,
      },
    );
    const source = defineSource({
      provider,
      getEvaluationContext: () => ({ targetingKey: 'u1', plan: undefined }),
    });
    const providerOptions = { customOption: 'override' };
    const postProcess = vi.fn(() => false);
    const a = flag<boolean>({ key: 'a', source, providerOptions, postProcess });
    const overrides = await encryptOverrides({ a: true }, secret);

    const value = await runtime.onInvoke(
      new Request('https://shop.example/', {
        headers: { cookie: `flag-overrides=${overrides}` },
      }),
      () => a(),
    );

    expect(value).toBe(true);
    expect(postProcess).not.toHaveBeenCalled();
    expect(experimental_reportOverride).toHaveBeenCalledWith({
      key: 'a',
      value: true,
      providerOptions,
      context: { targetingKey: 'u1' },
    });
    expect(order).toEqual(['initialize', 'report']);
    expect(provider.resolve).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });
});

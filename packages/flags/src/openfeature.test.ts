/**
 * The provider types of the SDK fit the OpenFeature server SDK, which is
 * only a dev dependency: a provider of OpenFeature can be the provider of a
 * source, and the SDK passes an evaluation context and a logger which
 * OpenFeature accepts.
 */
import type {
  EvaluationContext as OpenFeatureContext,
  Logger as OpenFeatureLogger,
  Provider as OpenFeatureProvider,
} from '@openfeature/server-sdk';
import { InMemoryProvider } from '@openfeature/server-sdk';
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import { evaluate } from './evaluate';
import { flag } from './flag';
import type { EvaluationContext, Logger, Provider } from './provider-types';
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

describe('the provider types', () => {
  it('take each provider of the OpenFeature server SDK', () => {
    expectTypeOf<OpenFeatureProvider>().toMatchTypeOf<Provider>();
    expectTypeOf<InMemoryProvider>().toMatchTypeOf<Provider>();
  });

  it('give the provider an evaluation context and a logger of OpenFeature', () => {
    expectTypeOf<EvaluationContext>().toMatchTypeOf<OpenFeatureContext>();
    expectTypeOf<Logger>().toMatchTypeOf<OpenFeatureLogger>();
  });
});

describe('a provider of the OpenFeature server SDK', () => {
  it('evaluates the flags of a source', async () => {
    const provider = new InMemoryProvider({
      'show-banner': {
        variants: { on: true, off: false },
        defaultVariant: 'off',
        disabled: false,
        contextEvaluator: (context) =>
          context.targetingKey === 'beta' ? 'on' : 'off',
      },
      'hero-text': {
        variants: { a: 'Welcome', b: 'Sale' },
        defaultVariant: 'b',
        disabled: false,
      },
    });
    const source = defineSource({
      provider,
      getEvaluationContext: ({ request }) => ({
        targetingKey: request.cookies.get('user')?.value ?? 'anonymous',
      }),
    });
    const showBanner = flag({ key: 'show-banner', source });
    const heroText = flag({ key: 'hero-text', source, type: 'string' });
    const missing = flag({ key: 'missing', source, defaultValue: true });

    const values = await runtime.onInvoke(
      new Request('https://shop.example/', {
        headers: { cookie: 'user=beta' },
      }),
      () => Promise.all([showBanner(), heroText(), missing()]),
    );

    // An unknown flag is FLAG_NOT_FOUND: the flag returns its defaultValue
    expect(values).toEqual([true, 'Sale', true]);
  });
});

it('shares bulk reads by context and isolates failures and cached values', async () => {
  const bulk = vi.fn<
    NonNullable<Provider['experimental_resolveBulkEvaluation']>
  >((items) =>
    items.map((item) => ({ value: item.key === 'failed' ? 123 : true })),
  );
  const provider = {
    metadata: { name: 'test' },
    resolveBooleanEvaluation: vi.fn(),
    experimental_resolveBulkEvaluation: bulk,
    initialize: vi.fn(),
  };
  const source = defineSource({ provider });
  const providerOptions = { experimental_exposureLogging: false };
  const first = flag({ key: 'first', source, providerOptions });
  const failed = flag({
    key: 'failed',
    source,
    type: 'string',
    defaultValue: 'fallback',
  });
  const other = flag({
    key: 'other',
    source: defineSource({
      provider,
      getEvaluationContext: () => ({ targetingKey: 'other' }),
    }),
  });
  await runtime.onInvoke(new Request('https://example.com'), async () => {
    expect(await evaluate([first, failed, first, other])).toEqual([
      true,
      'fallback',
      true,
      true,
    ]);
    expect(await first()).toBe(true);
  });
  expect(provider.initialize).toHaveBeenCalledOnce();
  expect(provider.resolveBooleanEvaluation).not.toHaveBeenCalled();
  expect(bulk).toHaveBeenCalledTimes(2);
  expect(bulk).toHaveBeenCalledWith(
    [
      { key: 'first', type: 'boolean', defaultValue: false, providerOptions },
      { key: 'failed', type: 'string', defaultValue: 'fallback' },
    ],
    {},
    expect.anything(),
  );
  expect(bulk).toHaveBeenCalledWith(
    [expect.objectContaining({ key: 'other' })],
    { targetingKey: 'other' },
    expect.anything(),
  );
});

it('shares pending bulk decisions with individual and concurrent reads', async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const bulk = vi.fn(async () => {
    started.resolve();
    await release.promise;
    return [{ value: true }];
  });
  const provider = {
    metadata: { name: 'pending' },
    resolveBooleanEvaluation: vi.fn(),
    experimental_resolveBulkEvaluation: bulk,
  };
  const feature = flag({ key: 'pending', source: defineSource({ provider }) });
  await runtime.onInvoke(new Request('https://example.com'), async () => {
    const first = evaluate([feature, feature]);
    await started.promise;
    const second = evaluate({ feature });
    const single = feature();
    release.resolve();
    expect(await Promise.all([first, second, single])).toEqual([
      [true, true],
      { feature: true },
      true,
    ]);
  });
  expect(bulk).toHaveBeenCalledOnce();
  expect(provider.resolveBooleanEvaluation).not.toHaveBeenCalled();
});

it('applies each default when a bulk provider rejects', async () => {
  const source = defineSource({
    provider: {
      metadata: { name: 'unavailable' },
      resolveBooleanEvaluation: vi.fn(),
      experimental_resolveBulkEvaluation: async () => {
        throw new Error('offline');
      },
    },
  });
  const a = flag({ key: 'a', source, defaultValue: true });
  const b = flag({ key: 'b', source, defaultValue: false });
  expect(await evaluate({ a, b }, new Request('https://example.com'))).toEqual({
    a: true,
    b: false,
  });
});

it('batches concurrent calls within a request but not sequential calls', async () => {
  const single = vi.fn(async () => ({ value: true }));
  const bulk = vi.fn(() => [{ value: true }, { value: false }]);
  const source = defineSource({
    provider: {
      metadata: { name: 'automatic' },
      resolveBooleanEvaluation: single,
      experimental_resolveBulkEvaluation: bulk,
    },
  });
  const a = flag({ key: 'a', source });
  const b = flag({ key: 'b', source });
  const request = () => new Request('https://example.com');
  await runtime.onInvoke(request(), async () => {
    expect(await a()).toBe(true);
    expect(await b()).toBe(true);
  });
  expect(bulk).not.toHaveBeenCalled();
  expect(single).toHaveBeenCalledTimes(2);
  const req = request();
  expect(await Promise.all([a(req), b(req), a(req)])).toEqual([
    true,
    false,
    true,
  ]);
  expect(await b(req)).toBe(false);
  expect(bulk).toHaveBeenCalledOnce();
  expect(single).toHaveBeenCalledTimes(2);
  await Promise.all([a(request()), b(request())]);
  expect(single).toHaveBeenCalledTimes(4);
});

it('does not wait for a slower provider or combine different contexts', async () => {
  const gate = Promise.withResolvers<void>();
  const slow = defineSource({
    provider: {
      metadata: { name: 'slow' },
      resolveBooleanEvaluation: vi.fn(),
      experimental_resolveBulkEvaluation: async () => {
        await gate.promise;
        return [{ value: true }, { value: false }];
      },
    },
  });
  const single = vi.fn(async () => ({ value: true }));
  const bulk = vi.fn(() => [{ value: true }, { value: false }]);
  const provider = {
    metadata: { name: 'fast' },
    resolveBooleanEvaluation: single,
    experimental_resolveBulkEvaluation: bulk,
  };
  const fast = defineSource({ provider });
  const other = defineSource({
    provider,
    getEvaluationContext: () => ({ targetingKey: 'other' }),
  });
  await runtime.onInvoke(new Request('https://example.com'), async () => {
    const pending = [
      flag({ key: 'slow-a', source: slow })(),
      flag({ key: 'slow-b', source: slow })(),
    ];
    const values = await Promise.all([
      flag({ key: 'fast-a', source: fast })(),
      flag({ key: 'other', source: other })(),
      flag({ key: 'fast-b', source: fast })(),
    ]);
    expect(values).toEqual([true, true, false]);
    expect(single).toHaveBeenCalledOnce();
    expect(bulk).toHaveBeenCalledOnce();
    gate.resolve();
    expect(await Promise.all(pending)).toEqual([true, false]);
  });
});

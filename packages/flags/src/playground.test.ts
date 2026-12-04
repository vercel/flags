/**
 * A walkthrough of the features of v5 of the SDK. Each group shows one
 * feature as an application would use it. The tests show that the features
 * work and how the API feels. They do not test each detail: the other test
 * files do that.
 *
 * Keep this file up to date when you add a feature.
 */
import { TypedInMemoryProvider } from '@openfeature/server-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { evaluateFlags } from './flag-evaluation';
import {
  defineFlag,
  defineSource,
  encryptOverrides,
  FlagEvaluationError,
  type Provider,
} from './index';
import { runtime } from './runtime-module';
import '../test/without-framework';

// A provider with some flags. In an application, this is the OpenFeature
// provider of a flag management system, e.g. LaunchDarkly.
function createProvider() {
  return new TypedInMemoryProvider({
    'summer-sale': {
      variants: { on: true, off: false },
      defaultVariant: 'on',
      disabled: false,
    },
    'new-checkout': {
      variants: { on: true, off: false },
      defaultVariant: 'off',
      disabled: false,
      // On for alice only
      contextEvaluator: (context) => (context.user === 'alice' ? 'on' : 'off'),
    },
    'banner-text': {
      variants: { short: 'Sale', long: 'Summer sale: 20% off' },
      defaultVariant: 'long',
      disabled: false,
    },
  } as const);
}

const secret = 'yuhyxaVI0Zue85SguKlMIUQojvJyBPzm95fFYvOa4Rc';

let errors: string[];

beforeEach(() => {
  runtime.reset();
  errors = [];
  vi.spyOn(console, 'error').mockImplementation((message) => {
    errors.push(String(message));
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('1. Sources and flags', () => {
  it('defines a flag of a source and evaluates it', async () => {
    // A source links flags to a flag project in a flag management system
    // (system), and to the OpenFeature provider which evaluates them
    const launchdarkly = defineSource({
      provider: createProvider(),
      project: { system: 'launchdarkly', projectId: 'shop' },
    });

    const summerSale = launchdarkly.bindFlag('summer-sale');

    expect(await summerSale()).toBe(true);
    expect(summerSale.key).toBe('summer-sale');
    expect(summerSale.source.project).toEqual({
      system: 'launchdarkly',
      projectId: 'shop',
    });
  });

  it('initializes the provider one time, before its first evaluation', async () => {
    const steps: string[] = [];
    const flags = createProvider();
    const provider: Provider = {
      metadata: { name: 'remote' },
      async initialize() {
        steps.push('initialize');
      },
      resolveBooleanEvaluation(key, defaultValue, context, logger) {
        steps.push(`evaluate ${key}`);
        return flags.resolveBooleanEvaluation(
          key,
          defaultValue,
          context,
          logger,
        );
      },
    };
    const source = defineSource({ provider });
    const summerSale = source.bindFlag('summer-sale');

    await Promise.all([summerSale(), summerSale()]);

    expect(steps).toEqual([
      'initialize',
      'evaluate summer-sale',
      'evaluate summer-sale',
    ]);
  });
});

describe('2. Inline flags', () => {
  it('decides the value in the code, without a provider', async () => {
    const beta = defineFlag({
      key: 'beta',
      decide: (request) => request?.cookies.get('beta')?.value === '1',
    });

    expect(await beta()).toBe(false);
    expect(
      await runtime.onInvoke(
        new Request('https://shop.example', { headers: { cookie: 'beta=1' } }),
        () => beta(),
      ),
    ).toBe(true);
  });
});

describe('3. Types, options and default values', () => {
  it('evaluates a flag of a different type', async () => {
    const source = defineSource({ provider: createProvider() });
    const bannerText = source.bindFlag('banner-text', {
      type: 'string',
      options: ['Sale', 'Summer sale: 20% off'],
    });

    expect(await bannerText()).toBe('Summer sale: 20% off');
    expect(bannerText.options).toEqual([
      { value: 'Sale' },
      { value: 'Summer sale: 20% off' },
    ]);
  });

  it('returns the default value when the evaluation fails', async () => {
    const source = defineSource({ provider: createProvider() });
    const missing = source.bindFlag('missing', { defaultValue: false });

    expect(await missing()).toBe(false);
    // One line, so that a broken flag does not fill the logs
    expect(errors).toEqual([
      expect.stringMatching(
        /^flags: Could not evaluate flag "missing": .*\. Returned the default value: false\.$/,
      ),
    ]);
  });

  it('throws a FlagEvaluationError without a default value', async () => {
    const source = defineSource({ provider: createProvider() });
    const missing = source.bindFlag('missing');

    await expect(missing()).rejects.toBeInstanceOf(FlagEvaluationError);
  });
});

describe('4. The evaluation context', () => {
  it('creates the context in a chain: call side, flag, source', async () => {
    // The source turns what its flags give into the context of the
    // provider
    const source = defineSource({
      provider: createProvider(),
      getEvaluationContext: (_request, context: { userId: string }) => ({
        user: context.userId,
      }),
    });
    // The flag turns what the call side gives into the input of the source
    const newCheckout = source.bindFlag('new-checkout', {
      getEvaluationContext: (_request, context: { session: string }) => ({
        userId: context.session.split(':')[0] ?? 'anonymous',
      }),
    });

    expect(
      await newCheckout({ evaluationContext: { session: 'alice:42' } }),
    ).toBe(true);
    expect(await newCheckout({ evaluationContext: { session: 'bob:7' } })).toBe(
      false,
    );
  });

  it('can read the request in each step', async () => {
    const source = defineSource({
      provider: createProvider(),
      getEvaluationContext: (request) => ({
        user: request?.cookies.get('user')?.value ?? null,
      }),
    });
    const newCheckout = source.bindFlag('new-checkout');

    const value = await runtime.onInvoke(
      new Request('https://shop.example', {
        headers: { cookie: 'user=alice' },
      }),
      () => newCheckout(),
    );

    expect(value).toBe(true);
  });
});

describe('5. The request', () => {
  it('evaluates each flag one time for each request and input', async () => {
    const provider = createProvider();
    const resolve = vi.spyOn(provider, 'resolveBooleanEvaluation');
    const source = defineSource({ provider });
    const summerSale = source.bindFlag('summer-sale');
    const newCheckout = source.bindFlag('new-checkout');

    await runtime.onInvoke(new Request('https://shop.example'), async () => {
      await summerSale();
      await summerSale();
      await evaluateFlags([summerSale, newCheckout]);
    });

    expect(resolve).toHaveBeenCalledTimes(2);
  });
});

describe('6. Overrides of Flags Explorer', () => {
  it('uses the override instead of the provider', async () => {
    vi.stubEnv('FLAGS_SECRET', secret);
    const source = defineSource({ provider: createProvider() });
    const summerSale = source.bindFlag('summer-sale');
    const token = await encryptOverrides({ 'summer-sale': false }, secret);

    const value = await runtime.onInvoke(
      new Request('https://shop.example', {
        headers: { cookie: `flag-overrides=${token}` },
      }),
      () => summerSale(),
    );

    expect(value).toBe(false);
  });
});

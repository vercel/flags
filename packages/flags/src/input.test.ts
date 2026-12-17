import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  codeSource,
  providerWith,
  type TestProvider,
} from './__fixtures__/provider';
import { evaluate, getEvaluatedFlagValues } from './evaluate';
import { flag } from './flag';
import type { Flag, FlagWithInput } from './flag-types';
import { generatePermutations, precompute } from './precompute';
import { runtime } from './runtime';
import {
  defineSource,
  type GetEvaluationContextParams,
  type Source,
} from './source';

// The framework gives no request: each flag gets it from the runtime
vi.mock('next/headers', () => ({
  headers: vi.fn(() => {
    throw new Error('headers() must not be called');
  }),
  cookies: vi.fn(() => {
    throw new Error('cookies() must not be called');
  }),
}));

type PageContext = {
  page: { slug: string };
  user: { id: string };
  disableExposureLogging?: boolean;
};
type PageInput = { slug: string; disableExposureLogging?: boolean };

function requestWith(headers: Record<string, string> = {}) {
  return new Request('https://shop.example/', { headers });
}

/** A provider which returns the slug of the evaluation context */
function slugProvider(): TestProvider {
  return providerWith(
    (_key, context) => `${(context as PageContext).page.slug}`,
  );
}

/** A source whose flags need the slug of the page */
function pageSource(provider: TestProvider = slugProvider()) {
  const getEvaluationContext = vi.fn(
    ({
      request,
      input,
    }: GetEvaluationContextParams<PageInput>): PageContext => ({
      page: { slug: input.slug },
      user: { id: request.cookies.get('user-id')?.value ?? 'anonymous' },
      // A setting for the provider, which is not targeting data
      ...(input.disableExposureLogging ? { disableExposureLogging: true } : {}),
    }),
  );
  return {
    source: defineSource({ provider, getEvaluationContext }),
    getEvaluationContext,
    provider,
  };
}

describe('flag({ source: codeSource, input })', () => {
  it('gives getEvaluationContext the input and the request', async () => {
    const { source, getEvaluationContext, provider } = pageSource();
    const banner = flag({ key: 'banner', source, type: 'string' });

    const value = await runtime.onInvoke(
      requestWith({ cookie: 'user-id=u1' }),
      () => banner({ input: { slug: 'shoes' } }),
    );

    expect(value).toBe('shoes');
    expect(getEvaluationContext).toHaveBeenCalledWith(
      expect.objectContaining({ input: { slug: 'shoes' } }),
    );
    expect(provider.resolve).toHaveBeenCalledWith(
      'banner',
      '',
      { page: { slug: 'shoes' }, user: { id: 'u1' } },
      expect.anything(),
    );
  });

  it('calls getEvaluationContext one time for each request and input', async () => {
    const { source, getEvaluationContext } = pageSource();
    const a = flag({ key: 'a', source, type: 'string' });
    const b = flag({ key: 'b', source, type: 'string' });

    await runtime.onInvoke(requestWith(), async () => {
      const values = await Promise.all([
        a({ input: { slug: 'shoes' } }),
        // the same input in a different object
        b({ input: { slug: 'shoes' } }),
        a({ input: { slug: 'hats' } }),
      ]);
      expect(values).toEqual(['shoes', 'shoes', 'hats']);
    });

    expect(getEvaluationContext).toHaveBeenCalledTimes(2);
  });

  it('keeps one value for each flag and evaluation context', async () => {
    const { source, provider } = pageSource();
    const a = flag({ key: 'a', source, type: 'string' });

    await runtime.onInvoke(requestWith(), async () => {
      await a({ input: { slug: 'shoes' } });
      await a({ input: { slug: 'shoes' } });
      await a({ input: { slug: 'hats' } });
    });

    expect(provider.resolve).toHaveBeenCalledTimes(2);
  });

  it('lets getEvaluationContext put settings for the provider into the context', async () => {
    const provider = providerWith((_key, context) =>
      context.disableExposureLogging ? 'silent' : 'logged',
    );
    const { source } = pageSource(provider);
    const a = flag({ key: 'a', source, type: 'string' });

    const values = await runtime.onInvoke(requestWith(), () =>
      Promise.all([
        a({ input: { slug: 'shoes' } }),
        a({ input: { slug: 'shoes', disableExposureLogging: true } }),
      ]),
    );

    expect(values).toEqual(['logged', 'silent']);
  });

  it('takes the request in the options, e.g. in the Pages Router', async () => {
    const { source, provider } = pageSource();
    const a = flag({ key: 'a', source, type: 'string' });

    await expect(
      a({
        input: { slug: 'shoes' },
        request: requestWith({ cookie: 'user-id=u2' }),
      }),
    ).resolves.toBe('shoes');
    expect(provider.resolve).toHaveBeenCalledWith(
      'a',
      '',
      { page: { slug: 'shoes' }, user: { id: 'u2' } },
      expect.anything(),
    );
  });

  it('gives getEvaluationContext undefined without an input', async () => {
    const getEvaluationContext = vi.fn(
      ({
        input,
      }: GetEvaluationContextParams<{ slug?: string } | undefined>) => ({
        slug: input?.slug ?? 'home',
      }),
    );
    const source = defineSource({
      provider: providerWith((_key, context) => context.slug),
      getEvaluationContext,
    });
    const a = flag({ key: 'a', source, type: 'string' });

    await runtime.onInvoke(requestWith(), async () => {
      await expect(a()).resolves.toBe('home');
      await expect(a({})).resolves.toBe('home');
      await expect(a({ input: { slug: 'shoes' } })).resolves.toBe('shoes');
    });
    expect(getEvaluationContext).toHaveBeenCalledTimes(2);
  });

  it('gives the decide of the flag the context from the input', async () => {
    const { source } = pageSource();
    const a = flag({
      key: 'a',
      source,
      decide: ({ entities }) => entities?.page.slug === 'sale',
    });

    await runtime.onInvoke(requestWith(), async () => {
      await expect(a({ input: { slug: 'sale' } })).resolves.toBe(true);
      await expect(a({ input: { slug: 'shoes' } })).resolves.toBe(false);
    });
  });

  it('returns the defaultValue when getEvaluationContext throws for an input', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const source = defineSource({
      provider: providerWith(() => 'value'),
      getEvaluationContext: ({
        input,
      }: GetEvaluationContextParams<{ slug: string }>) => {
        if (!input.slug) {
          throw new Error('no slug');
        }
        return { slug: input.slug };
      },
    });
    const a = flag({
      key: 'a',
      source,
      type: 'string',
      defaultValue: 'default',
    });

    await runtime.onInvoke(requestWith(), async () => {
      await expect(a({ input: { slug: '' } })).resolves.toBe('default');
      await expect(a({ input: { slug: 'shoes' } })).resolves.toBe('value');
    });
    warn.mockRestore();
  });

  it('works for a flag without a source', async () => {
    const a = flag<boolean>({
      source: codeSource,
      key: 'a',
      decide: () => true,
    });

    await runtime.onInvoke(requestWith(), async () => {
      await expect(a({})).resolves.toBe(true);
    });
    await expect(a({ request: requestWith() })).resolves.toBe(true);
  });
});

describe('evaluate(flags, { input })', () => {
  it('gives the input to the flags of each source', async () => {
    const provider = providerWith(
      (key, context) => `${key}:${(context as PageContext).page.slug}`,
    );
    const { source, getEvaluationContext } = pageSource(provider);
    const a = flag({ key: 'a', source, type: 'string' });
    const b = flag({ key: 'b', source, type: 'string' });
    // A flag which does not go through the provider
    const c = flag({
      key: 'c',
      source,
      type: 'string',
      decide: ({ entities }) => `c:${entities?.page.slug}`,
    });

    const values = await runtime.onInvoke(requestWith(), () =>
      evaluate([a, b, c], { input: { slug: 'shoes' } }),
    );

    expect(values).toEqual(['a:shoes', 'b:shoes', 'c:shoes']);
    expect(provider.resolve).toHaveBeenCalledTimes(2);
    expect(getEvaluationContext).toHaveBeenCalledTimes(1);
  });

  it('gives one input to the flags of different sources', async () => {
    const pages = pageSource();
    const locales = defineSource({
      provider: providerWith((_key, context) => context.locale),
      getEvaluationContext: ({
        input,
      }: GetEvaluationContextParams<{ locale: string }>) => ({
        locale: input.locale,
      }),
    });
    const page = flag({ key: 'page', source: pages.source, type: 'string' });
    const locale = flag({ key: 'locale', source: locales, type: 'string' });

    const values = await runtime.onInvoke(requestWith(), () =>
      evaluate({ page, locale }, { input: { slug: 'shoes', locale: 'de' } }),
    );

    expect(values).toEqual({ page: 'shoes', locale: 'de' });
  });

  it('takes the request in the options', async () => {
    const { source } = pageSource();
    const a = flag({ key: 'a', source, type: 'string' });

    await expect(
      evaluate([a], { input: { slug: 'shoes' }, request: requestWith() }),
    ).resolves.toEqual(['shoes']);
  });

  it('still takes a request as the second argument', async () => {
    const a = flag<boolean>({
      source: codeSource,
      key: 'a',
      decide: () => true,
    });

    await expect(evaluate([a], requestWith())).resolves.toEqual([true]);
  });

  it('shares the values with the calls of the same input', async () => {
    const { source, provider } = pageSource();
    const a = flag({ key: 'a', source, type: 'string' });

    await runtime.onInvoke(requestWith(), async () => {
      await a({ input: { slug: 'shoes' } });
      await evaluate([a], { input: { slug: 'shoes' } });
      await expect(getEvaluatedFlagValues()).resolves.toEqual({ a: 'shoes' });
    });

    expect(provider.resolve).toHaveBeenCalledTimes(1);
  });
});

describe('types', () => {
  const { source } = pageSource();
  const pageFlag = flag({ key: 'page', source, type: 'string' });
  const plainFlag = flag<boolean>({
    source: codeSource,
    key: 'plain',
    decide: () => true,
  });
  const request = requestWith();

  it('infers the input from getEvaluationContext', () => {
    expectTypeOf(source).toEqualTypeOf<Source<PageContext, PageInput>>();
    expectTypeOf(pageFlag).toEqualTypeOf<
      FlagWithInput<string | number | boolean, PageContext, PageInput>
    >();
  });

  it('needs the input on each call of a flag with a required input', () => {
    // These calls only check the types, they do not run
    const check = () => {
      pageFlag({ input: { slug: 'shoes' } });
      pageFlag({ input: { slug: 'shoes' }, request });
      // @ts-expect-error the input is required
      pageFlag();
      // @ts-expect-error the input is required
      pageFlag({});
      // @ts-expect-error the input is required
      pageFlag(request);
      // @ts-expect-error the input has a slug
      pageFlag({ input: { id: 1 } });
      // @ts-expect-error not precomputable
      pageFlag('code', [plainFlag]);
    };
    expect(check).toBeTypeOf('function');
  });

  it('does not take an input for a flag without one', () => {
    const check = () => {
      plainFlag();
      plainFlag(request);
      plainFlag({});
      plainFlag({ request });
      plainFlag('code', [plainFlag]);
      // @ts-expect-error the flag has no input
      plainFlag({ input: { slug: 'shoes' } });
    };
    expect(check).toBeTypeOf('function');
  });

  it('makes the input optional when it can be undefined', () => {
    const optional = defineSource({
      provider: providerWith(() => true),
      getEvaluationContext: ({
        input,
      }: GetEvaluationContextParams<{ slug: string } | undefined>) => ({
        slug: input?.slug,
      }),
    });
    const f = flag({ key: 'f', source: optional });
    const check = () => {
      f();
      f(request);
      f({ input: { slug: 'shoes' } });
      f('code', [plainFlag]);
    };
    expect(check).toBeTypeOf('function');
  });

  it('can not precompute a flag with a required input', () => {
    const check = () => {
      precompute([plainFlag]);
      // @ts-expect-error the input is not known in advance
      precompute([pageFlag]);
      // @ts-expect-error the input is not known in advance
      generatePermutations([pageFlag]);
    };
    expect(check).toBeTypeOf('function');
  });

  it('needs an input in evaluate() which fits each flag', () => {
    const locales = defineSource({
      provider: providerWith(() => 'de'),
      getEvaluationContext: ({
        input,
      }: GetEvaluationContextParams<{ locale: string }>) => input,
    });
    const localeFlag = flag({ key: 'locale', source: locales, type: 'string' });
    const check = async () => {
      const [page, plain] = await evaluate([pageFlag, plainFlag], {
        input: { slug: 'shoes' },
      });
      expectTypeOf(page).toEqualTypeOf<string | number | boolean>();
      expectTypeOf(plain).toEqualTypeOf<boolean>();
      evaluate([pageFlag, localeFlag], {
        input: { slug: 'shoes', locale: 'de' },
      });
      evaluate(
        { pageFlag, localeFlag },
        {
          input: { slug: 'shoes', locale: 'de' },
        },
      );
      const pages = [pageFlag];
      const mixed = [pageFlag, localeFlag];
      const pageContext = { page: { slug: 'shoes' }, user: { id: 'u1' } };
      evaluate(pages, { evaluationContext: pageContext });
      evaluate(mixed, { evaluationContext: { ...pageContext, locale: 'de' } });
      // @ts-expect-error a non-tuple array still requires the page context
      evaluate(pages, { evaluationContext: {} });
      // @ts-expect-error a mixed array also requires the locale
      evaluate(mixed, { evaluationContext: pageContext });
      // @ts-expect-error a tuple also requires the locale
      evaluate([pageFlag, localeFlag], { evaluationContext: pageContext });
      // @ts-expect-error the locale is missing
      evaluate([pageFlag, localeFlag], { input: { slug: 'shoes' } });
      // @ts-expect-error the input is required
      evaluate([pageFlag]);
      // @ts-expect-error the input is required
      evaluate({ pageFlag }, request);
      evaluate([plainFlag]);
      evaluate([plainFlag], request);
      // @ts-expect-error no flag takes an input
      evaluate([plainFlag], { input: { slug: 'shoes' } });
    };
    expect(check).toBeTypeOf('function');
  });

  it('accepts each flag as Flag<any, any, any>', () => {
    const flags: readonly Flag<any, any, any>[] = [pageFlag, plainFlag];
    expect(flags).toHaveLength(2);
  });
});
it('uses a complete context for all evaluation methods', async () => {
  const { source, getEvaluationContext } = pageSource();
  const banner = flag({ key: 'banner', source, type: 'string' });
  const evaluationContext = { page: { slug: 'boots' }, user: { id: 'u1' } };
  await runtime.onInvoke(requestWith(), async () => {
    expect(await banner({ evaluationContext })).toBe('boots');
    expect((await banner.details({ evaluationContext })).value).toBe('boots');
    expect(await evaluate([banner], { evaluationContext })).toEqual(['boots']);
    expect(getEvaluationContext).not.toHaveBeenCalled();
  });
});

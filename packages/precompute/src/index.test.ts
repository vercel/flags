import { defineSource, flag } from 'flags';
import { expect, expectTypeOf, it, vi } from 'vitest';
import { definePrecomputed, InvalidCodeError, item } from './index';

const request = new Request('https://example.org/price');
const banner = item({ options: [false, true], resolve: () => true });

it('generates the same finite codes as request evaluation and reads only selected groups', async () => {
  const groups = definePrecomputed({
    root: { banner },
    pricing: {
      theme: item({
        options: ['dark', 'light'],
        resolve: async () => 'light' as const,
      }),
      plan: item({
        options: [null, { id: 1, active: true }],
        resolve: () => ({ active: true, id: 1 }),
      }),
    },
    other: { banner },
  });
  const { root, pricing } = groups;
  const params = await pricing.generateStaticParams();
  expect(params).toHaveLength(4);
  expect(new Set(params.map((p) => p['=pricing'])).size).toBe(4);
  const codes = await groups.resolve(['root', 'pricing'], request);
  const selected = { '=root': codes.root!, '=pricing': codes.pricing! };
  expect(await root.generateStaticParams()).toContainEqual({
    '=root': selected['=root'],
  });
  expect(params).toContainEqual({ '=pricing': selected['=pricing'] });
  const filtered = await pricing.staticParams({
    filter: (values) => values.plan === null,
  })();
  expect(filtered).toHaveLength(2);
  expect(filtered).not.toContainEqual({ '=pricing': selected['=pricing'] });
  const result = groups.read(selected);
  expectTypeOf(result.theme).toEqualTypeOf<'dark' | 'light'>();
  expectTypeOf(groups.read({ '=root': selected['=root'] })).toEqualTypeOf<{
    readonly banner: boolean;
  }>();
  expect(result).toEqual({
    banner: true,
    theme: 'light',
    plan: { active: true, id: 1 },
  });
  expect(root.read(selected)).toEqual({ banner: true });
});

it('rejects ancestor duplicates before resolving anything but permits siblings', async () => {
  const resolve = vi.fn(() => true);
  const shared = item({ options: [false, true], resolve });
  const groups = definePrecomputed({
    root: { banner },
    left: { discount: shared },
    right: { discount: shared },
  });
  await expect(
    groups.resolve(['left', 'root', 'right'], request),
  ).rejects.toThrow(/discount.*right.*left/);
  await expect(groups.resolve(['root', 'root'], request)).rejects.toThrow(
    /Repeated/,
  );
  expect(resolve).not.toHaveBeenCalled();
  await groups.resolve(['root', 'left'], request);
  await groups.resolve(['root', 'right'], request);
  expect(resolve).toHaveBeenCalledTimes(2);
});

it('preserves separate contexts for two items backed by one flag', async () => {
  const source = defineSource({
    getEvaluationContext: () => ({ cycle: 'none' }),
    provider: {
      metadata: { name: 'test' },
      resolveBooleanEvaluation: (_key, _fallback, context) => ({
        value: context.cycle === 'year',
      }),
    },
  });
  const discount = flag<boolean, { cycle: string }>({
    source,
    key: 'discount',
    defaultValue: false,
  });
  const { pricing } = definePrecomputed({
    pricing: {
      standard: discount,
      monthly: item(discount, { evaluationContext: { cycle: 'month' } }),
      yearly: item(discount, { evaluationContext: { cycle: 'year' } }),
    },
  });
  const code = await pricing.resolve(request);
  expect(pricing.read({ '=pricing': code })).toEqual({
    standard: false,
    monthly: false,
    yearly: true,
  });
  expect(await pricing.generateStaticParams()).toHaveLength(8);
  expectTypeOf(
    pricing.read({ '=pricing': code }).standard,
  ).toEqualTypeOf<boolean>();
});

it('rejects malformed, missing, excess, and out-of-range indexes', () => {
  const { root } = definePrecomputed({ root: { banner } });
  for (const value of [
    '',
    'flg~1~',
    'flg~1~01',
    'flg~1~2',
    'flg~2~1',
    'flg~1~1-0',
    'flg~1~NaN',
  ]) {
    expect(() => root.read({ '=root': value })).toThrow(InvalidCodeError);
  }
});

it('does not pass unlisted request values through the URL', async () => {
  const { root } = definePrecomputed({
    root: { plan: item({ options: ['basic'], resolve: () => 'unlisted' }) },
  });
  await expect(root.resolve(request)).rejects.toThrow(/Unlisted.*plan/);
});

it('supports input-based calls and derived items without evaluating them at build time', async () => {
  const getEvaluationContext = vi.fn(
    ({ input }: { input: { cycle: string } }) => input,
  );
  const source = defineSource<{ cycle: string }, { cycle: string }>({
    getEvaluationContext,
    provider: {
      metadata: { name: 'input' },
      resolveBooleanEvaluation: (_key, _fallback, context) => ({
        value: context.cycle === 'year',
      }),
    },
  });
  const discount = flag<boolean, { cycle: string }, { cycle: string }>({
    source,
    key: 'with-input',
    defaultValue: false,
  });
  const { plans } = definePrecomputed({
    plans: {
      month: item(discount, { input: { cycle: 'month' } }),
      year: item(discount, { input: { cycle: 'year' } }),
      label: item({
        options: ['offer', 'standard'],
        resolve: ({ request }) =>
          new URL(request.url).pathname === '/price' ? 'offer' : 'standard',
      }),
    },
  });
  expect(await plans.generateStaticParams()).toHaveLength(8);
  expect(getEvaluationContext).not.toHaveBeenCalled();
  const encoded = await plans.resolve(request);
  expect(plans.read({ '=plans': encoded })).toEqual({
    month: false,
    year: true,
    label: 'offer',
  });
  type Group = Parameters<typeof definePrecomputed>[0][string];
  expectTypeOf<{ discount: typeof discount }>().not.toExtend<Group>();
  type Args = Parameters<typeof item<typeof discount>>;
  expectTypeOf<
    [
      typeof discount,
      { input: { cycle: string }; evaluationContext: { cycle: string } },
    ]
  >().not.toExtend<Args>();
  expectTypeOf<[typeof discount]>().not.toExtend<Args>();
  expectTypeOf<
    [typeof discount, { input: { other: string } }]
  >().not.toExtend<Args>();
});

it('delegates an invalid group code to the framework', () => {
  const groups = definePrecomputed({ root: { banner } });
  expect(() =>
    groups.read({ '=root': 'unknown' }, () => {
      throw new Error('not found');
    }),
  ).toThrow('not found');
});

it('uses direct flags and callable items in the same typed constraints', async () => {
  const source = defineSource({
    provider: {
      metadata: { name: 'demo' },
      resolveBooleanEvaluation: (_key, value) => ({ value }),
    },
  });
  const plan = flag<'free' | 'pro'>({
    key: 'plan',
    type: 'string',
    source,
    options: [
      { value: 'free', label: 'Free' },
      { value: 'pro', label: 'Pro' },
    ],
    defaultValue: 'free',
    decide: ({ headers }) => (headers.get('x-plan') === 'pro' ? 'pro' : 'free'),
  });
  const premium = item({
    options: [false, true],
    resolve: ({ request }) => request.headers.get('x-plan') === 'pro',
  });
  const req = new Request(request, { headers: { 'x-plan': 'pro' } });
  expect(await premium(req)).toBe(true);
  const groups = definePrecomputed(
    { root: { plan, premium } },
    {
      constraints: [
        {
          when: { root: { premium: true } },
          requires: { root: { plan: 'pro' } },
        },
      ],
    },
  );
  expect(await groups.root.generateStaticParams()).toHaveLength(3);
  const result = groups.read({ '=root': await groups.root.resolve(req) });
  expectTypeOf(result.plan).toEqualTypeOf<'free' | 'pro'>();
  expect(result).toEqual({ plan: 'pro', premium: true });
  expect(() =>
    definePrecomputed(
      { root: { plan } },
      {
        // @ts-expect-error Rules must use a value of the direct flag.
        constraints: [{ forbid: { root: { plan: 'enterprise' } } }],
      },
    ),
  ).toThrow(/unknown option/);
});

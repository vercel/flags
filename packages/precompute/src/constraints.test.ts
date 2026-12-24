import { expect, it, vi } from 'vitest';
import {
  type Constraint,
  ConstraintViolationError,
  definePrecomputed,
  item,
} from './index';

const request = new Request('https://example.org');
const toggle = item({ options: [false, true], resolve: () => false });
const theme = item({ options: ['light', 'dark'], resolve: () => 'light' });
const definitions = {
  root: { banner: toggle, theme },
  pricing: { monthly: toggle, yearly: toggle },
};
const constraints = [
  {
    when: { pricing: { monthly: true } },
    requires: { root: { banner: true } },
  },
  { forbid: { root: { theme: 'dark' }, pricing: { yearly: true } } },
  { forbid: { pricing: { monthly: true, yearly: true } } },
] as const satisfies readonly Constraint<typeof definitions>[];

it('fixes parent values, returns only the child segment and agrees with joint generation', async () => {
  const groups = definePrecomputed(definitions, { constraints });
  const parents = await groups.root.generateStaticParams();
  expect(parents).toHaveLength(4);
  const variants = [];
  const counts = [];
  for (const params of parents) {
    const children = await groups.pricing.generateStaticParams({ params });
    counts.push(children.length);
    for (const child of children) {
      expect(Object.keys(child)).toEqual(['=pricing']);
      const full = { ...params, ...child };
      variants.push(full);
      const { banner, theme, monthly, yearly } = groups.read(full);
      expect(!monthly || banner).toBe(true);
      expect(theme === 'light' || !yearly).toBe(true);
      expect(monthly && yearly).toBe(false);
    }
  }
  expect(counts).toEqual([2, 1, 3, 2]);
  const combined = await groups.staticParams(['root', 'pricing'])();
  expect(combined).toHaveLength(8);
  expect(combined).toEqual(expect.arrayContaining(variants));
  const [parent] = parents;
  await expect(
    groups.root.generateStaticParams({ params: parent }),
  ).rejects.toThrow(/Repeated/);
});

it('uses allowed rows to project only feasible parents at the leaf, leaving a sibling page intact', async () => {
  const groups = definePrecomputed(definitions, {
    constraints: [
      {
        allowed: [
          { root: { banner: true }, pricing: { monthly: false, yearly: true } },
          { root: { banner: true }, pricing: { monthly: true, yearly: false } },
        ],
      },
    ],
  });
  const parents = await groups.root.generateStaticParams();
  expect(parents).toHaveLength(4);
  await expect(
    groups.pricing.generateStaticParams({ params: parents[0] }),
  ).rejects.toThrow(/leaf/);
  const rows = await groups.staticParams(['root', 'pricing'])();
  expect(rows).toHaveLength(4);
  for (const row of rows) {
    const { banner, monthly, yearly } = groups.read(row);
    expect(banner).toBe(true);
    expect(monthly).not.toBe(yearly);
  }
});

it('rejects conflicting requests and reads without changing assignments', async () => {
  const groups = definePrecomputed(definitions, {
    constraints: [
      {
        when: { root: { theme: 'light', banner: false } },
        requires: { pricing: { monthly: false, yearly: true } },
      },
    ],
  });
  await expect(groups.resolve(['root', 'pricing'], request)).rejects.toThrow(
    ConstraintViolationError,
  );
  const parent = await groups.root.resolve(request);
  const child = await groups.pricing.resolve(request);
  const params = { '=root': parent, '=pricing': child };
  expect(() => groups.read(params)).toThrow(ConstraintViolationError);
  expect(() =>
    groups.pricing.read(params, () => {
      throw new Error('404');
    }),
  ).toThrow('404');
  expect(groups.root.read({ '=root': parent }).theme).toBe('light');
});

it('prunes a large product before materializing variants or calling resolvers', async () => {
  const resolve = vi.fn(() => true);
  const items = Object.fromEntries(
    Array.from({ length: 30 }, (_, i) => [
      i,
      item({ options: [false, true], resolve }),
    ]),
  );
  const groups = definePrecomputed(
    { large: items },
    {
      constraints: Object.keys(items).map((key) => ({
        forbid: { large: { [key]: false } },
      })),
    },
  );
  expect(await groups.large.generateStaticParams()).toHaveLength(1);
  expect(resolve).not.toHaveBeenCalled();
});

it('validates dynamic input and does not widen inferred types from rules', () => {
  expect(() =>
    definePrecomputed(definitions, {
      constraints: [
        // @ts-expect-error invalid group
        { forbid: { shop: { theme: 'light' } } },
      ],
    }),
  ).toThrow(/unknown group/);
  expect(() =>
    definePrecomputed(definitions, {
      constraints: [
        {
          when: { root: { theme: 'light' } },
          // @ts-expect-error wrong item
          requires: { pricing: { montly: true } },
        },
      ],
    }),
  ).toThrow(/unknown item/);
  expect(() =>
    definePrecomputed(definitions, {
      constraints: [
        // @ts-expect-error the second argument cannot add an option
        { forbid: { root: { theme: 'blue' } } },
      ],
    }),
  ).toThrow(/unknown option/);
  expect(() =>
    definePrecomputed(definitions, {
      constraints: [
        // @ts-expect-error a boolean item cannot take a string
        { allowed: [{ root: { banner: 'false' } }] },
      ],
    }),
  ).toThrow(/unknown option/);
  expect(() =>
    definePrecomputed(definitions, {
      constraints: [
        { allowed: [{ root: { banner: true } }, { root: { theme: 'light' } }] },
      ],
    }),
  ).toThrow(/same items/);
});

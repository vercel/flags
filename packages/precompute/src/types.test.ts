import { expectTypeOf, it } from 'vitest';
import type { Parent, precomputed, staticParams, VariantOf } from './index';

const variants = async (_parent: Parent<'pricing'>) =>
  [
    { market: 'US', discount: false },
    { market: 'US', discount: true },
    { market: 'DE', discount: false },
  ] as const;
type Pricing = VariantOf<typeof variants>;
type Root = { theme: 'light' | 'dark' };

declare module './index' {
  interface PrecomputeParents {
    root: never;
    pricing: 'root';
    details: 'root' | 'pricing';
  }
  interface PrecomputeGroups {
    root: Root;
    pricing: Pricing;
  }
}

it('infers just the groups at this level and preserves variant correlations', () => {
  type Layout = Awaited<ReturnType<typeof precomputed<{ '=root': string }>>>;
  type Page = Awaited<
    ReturnType<typeof precomputed<{ '=root': string; '=pricing': string }>>
  >;
  expectTypeOf<Parent<'pricing'>>().toEqualTypeOf<Root>();
  expectTypeOf<Parent<'details'>>().toEqualTypeOf<Root & Pricing>();
  expectTypeOf<Layout>().toEqualTypeOf<Root>();
  expectTypeOf<Page>().toEqualTypeOf<Root & Pricing>();
  expectTypeOf<
    Extract<Page, { market: 'DE' }>['discount']
  >().toEqualTypeOf<false>();
  expectTypeOf<
    ReturnType<ReturnType<typeof staticParams<'pricing'>>>
  >().toEqualTypeOf<{ '=pricing': string }[]>();
});

import { expectTypeOf, it } from 'vitest';
import type { precomputed, staticParams, VariantOf } from './index';

const variants = async () =>
  [
    { market: 'US', discount: false },
    { market: 'US', discount: true },
    { market: 'DE', discount: false },
  ] as const;
type Pricing = VariantOf<typeof variants>;
type Root = { theme: 'light' | 'dark' };

declare module './index' {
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
  expectTypeOf<Layout>().toEqualTypeOf<Root>();
  expectTypeOf<Page>().toEqualTypeOf<Root & Pricing>();
  expectTypeOf<
    Extract<Page, { market: 'DE' }>['discount']
  >().toEqualTypeOf<false>();
  expectTypeOf<
    ReturnType<ReturnType<typeof staticParams<'pricing'>>>
  >().toEqualTypeOf<{ '=pricing': string }[]>();
});

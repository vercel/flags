import { definePrecomputed, item } from '@flags-sdk/precompute';
import { flag } from 'flags';
import * as local from './flags/sources/local';

const banner = flag<boolean>({
  key: 'banner',
  source: local,
  defaultValue: false,
  decide: ({ headers }) => headers.get('x-demo-banner') === 'on',
});

const discount = flag<boolean, { cycle: string }>({
  key: 'discount',
  source: local,
  defaultValue: false,
  decide: ({ entities, headers }) => {
    const cycle = headers.get('x-demo-cycle') ?? 'year';
    if (cycle !== entities?.cycle) {
      return false;
    }
    if (cycle === 'month') {
      return headers.get('x-demo-banner') === 'on';
    }
    return headers.get('x-demo-theme') !== 'dark';
  },
});

export const precomputed = definePrecomputed(
  {
    root: {
      banner,
      theme: item({
        options: ['light', 'dark'],
        resolve: ({ request }) =>
          request.headers.get('x-demo-theme') === 'dark' ? 'dark' : 'light',
      }),
    },
    pricing: {
      monthly: item(discount, { evaluationContext: { cycle: 'month' } }),
      yearly: item(discount, { evaluationContext: { cycle: 'year' } }),
    },
  },
  {
    constraints: [
      {
        when: { pricing: { monthly: true } },
        requires: { root: { banner: true } },
      },
      { forbid: { root: { theme: 'dark' }, pricing: { yearly: true } } },
      { forbid: { pricing: { monthly: true, yearly: true } } },
    ],
  },
);

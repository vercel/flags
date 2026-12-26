import type { VariantOf } from '@flags-sdk/next-precompute';

export async function variants() {
  return [
    { market: 'DE', discount: false },
    { market: 'US', discount: false },
    { market: 'US', discount: true },
  ] as const;
}

export default async function precompute(
  request: Request,
): Promise<VariantOf<typeof variants>> {
  if (request.headers.get('x-market') === 'DE') {
    return { market: 'DE', discount: false };
  }
  const { exampleFlag } = await import('@/example.flags');
  const discount =
    request.headers.get('x-offer') === 'on' && (await exampleFlag(request));
  return { discount, market: 'US' };
}

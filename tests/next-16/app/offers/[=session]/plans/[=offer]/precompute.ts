import type { Parent, VariantOf } from '@flags-sdk/precompute';

export async function variants({ authenticated }: Parent<'offer'>) {
  if (authenticated) {
    return [{ offer: 'none' }] as const;
  }
  return [
    { offer: 'trial' },
    { offer: 'discount' },
    { offer: 'none' },
  ] as const;
}

export default function precompute(
  request: Request,
  { authenticated }: Parent<'offer'>,
): VariantOf<typeof variants> {
  if (authenticated) {
    return { offer: 'none' };
  }
  return {
    offer: request.headers.get('x-offer') === 'discount' ? 'discount' : 'trial',
  };
}

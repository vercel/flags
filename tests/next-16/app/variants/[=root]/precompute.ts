import type { VariantOf } from '@flags-sdk/next-precompute';

export function variants() {
  return [{ theme: 'light' }, { theme: 'dark' }] as const;
}

export default function precompute(
  request: Request,
): VariantOf<typeof variants> {
  return {
    theme: request.headers.get('x-theme') === 'dark' ? 'dark' : 'light',
  };
}

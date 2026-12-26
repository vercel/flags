import type { VariantOf } from '@flags-sdk/precompute';

export function variants() {
  return [{ authenticated: true }, { authenticated: false }] as const;
}

export default function precompute(
  request: Request,
): VariantOf<typeof variants> {
  // Simulate a session in this fixture.
  return { authenticated: request.headers.get('x-test-session') === 'on' };
}

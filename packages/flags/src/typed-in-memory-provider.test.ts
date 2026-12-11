import { afterEach, describe, expect, it, vi } from 'vitest';
import { flag } from './flag';
import { runtime } from './runtime';
import { defineSource } from './source';
import { TypedInMemoryProvider } from './typed-in-memory-provider';

vi.mock('next/headers', () => ({
  headers: vi.fn(() => {
    throw new Error('headers() must not be called');
  }),
  cookies: vi.fn(() => {
    throw new Error('cookies() must not be called');
  }),
}));

function inRequest<T>(fn: () => Promise<T>, cookie?: string): Promise<T> {
  return runtime.onInvoke(
    new Request('https://shop.example/', {
      headers: cookie ? { cookie } : {},
    }),
    fn,
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('TypedInMemoryProvider', () => {
  // Untyped here: the types come from a flags file, see compile.test.ts
  const provider = new TypedInMemoryProvider<any>({
    'qa-tester': (context: { email?: string }) =>
      context.email?.endsWith('@vercel.com') ?? false,
    phase: 'beta',
    teams: async (context: { email?: string }) =>
      context.email ? [context.email] : [],
    broken: () => {
      throw new Error('no database');
    },
  });
  const code = defineSource({
    provider,
    getEvaluationContext: ({ request }) => ({
      email: request.cookies.get('email')?.value,
    }),
  });

  it('decides a flag with a function of the evaluation context', async () => {
    const qaTester = flag({
      key: 'qa-tester',
      source: code,
      defaultValue: false,
    });
    await expect(
      inRequest(() => qaTester(), 'email=a@vercel.com'),
    ).resolves.toBe(true);
    await expect(
      inRequest(() => qaTester(), 'email=a@example.com'),
    ).resolves.toBe(false);
  });

  it('decides a flag with a value, or an async function', async () => {
    const phase = flag({
      key: 'phase',
      source: code,
      type: 'string',
      options: ['off', 'beta'],
      defaultValue: 'off',
      additionalOptions: false,
    });
    const teams = flag({
      key: 'teams',
      source: code,
      type: 'json',
      defaultValue: [],
    });
    await expect(inRequest(() => phase())).resolves.toBe('beta');
    await expect(inRequest(() => teams(), 'email=a@b.c')).resolves.toEqual([
      'a@b.c',
    ]);
  });

  it('returns the defaultValue for a flag without a resolver, or with an error', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const missing = flag({ key: 'missing', source: code, defaultValue: true });
    const broken = flag({ key: 'broken', source: code, defaultValue: true });
    await expect(inRequest(() => missing())).resolves.toBe(true);
    await expect(inRequest(() => broken())).resolves.toBe(true);

    await expect(
      provider.resolveBooleanEvaluation('missing', false, {}),
    ).resolves.toEqual({
      value: false,
      reason: 'ERROR',
      errorCode: 'FLAG_NOT_FOUND',
      errorMessage:
        'The provider "typed-in-memory" has no resolver for the flag "missing".',
    });
    await expect(
      provider.resolveBooleanEvaluation('broken', false, {}),
    ).resolves.toEqual({
      value: false,
      reason: 'ERROR',
      errorCode: 'GENERAL',
      errorMessage: 'no database',
    });
  });

  it('gives the reason of each value', async () => {
    await expect(
      provider.resolveStringEvaluation('phase', 'off', {}),
    ).resolves.toEqual({ value: 'beta', reason: 'STATIC' });
    await expect(
      provider.resolveBooleanEvaluation('qa-tester', false, {
        email: 'a@vercel.com',
      }),
    ).resolves.toEqual({ value: true, reason: 'TARGETING_MATCH' });
  });

  it('does not take an inherited property as a resolver', async () => {
    await expect(
      provider.resolveBooleanEvaluation('toString', false, {}),
    ).resolves.toMatchObject({ errorCode: 'FLAG_NOT_FOUND' });
  });
});

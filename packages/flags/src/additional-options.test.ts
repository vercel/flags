import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { providerOf } from './__fixtures__/provider';
import { flag } from './flag';
import type { FlagValue } from './flag-types';
import { encryptOverrides } from './lib/crypto';
import { serialize } from './precompute';
import { runtime } from './runtime';
import { defineSource } from './source';

vi.mock('next/headers', () => ({
  headers: vi.fn(() => {
    throw new Error('headers() must not be called');
  }),
  cookies: vi.fn(() => {
    throw new Error('cookies() must not be called');
  }),
}));

const secret = 'yuhyxaVI0Zue85SguKlMIUQojvJyBPzm95fFYvOa4Rc';

function inRequest<T>(fn: () => Promise<T>, cookie?: string): Promise<T> {
  return runtime.onInvoke(
    new Request('https://shop.example/', {
      headers: cookie ? { cookie } : {},
    }),
    fn,
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('flags with additionalOptions: false', () => {
  const checkout = (values: Record<string, unknown>) =>
    flag<'control' | 'express'>({
      key: 'checkout',
      source: defineSource({ provider: providerOf(values) }),
      type: 'string',
      options: ['control', 'express'],
      defaultValue: 'control',
      additionalOptions: false,
    });

  it('returns a value of the provider which is an option', async () => {
    const flagOf = checkout({ checkout: 'express' });
    await expect(inRequest(() => flagOf())).resolves.toBe('express');
    expect(flagOf.additionalOptions).toBe(false);
  });

  it('returns the defaultValue for a value of the provider which is not an option', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('NODE_ENV', 'production');
    const flagOf = checkout({ checkout: 'turbo' });

    await expect(inRequest(() => flagOf())).resolves.toBe('control');
    expect(warn).toHaveBeenCalledWith(
      'flags: Flag "checkout" is falling back to its defaultValue after catching the following error',
      expect.objectContaining({
        code: 'TYPE_MISMATCH',
        message:
          'flags: Could not evaluate flag "checkout": The flag "checkout" has additionalOptions: false, but "turbo" is not one of its options.',
      }),
    );
  });

  it('checks the value of decide too', async () => {
    vi.spyOn(console, 'info').mockImplementation(() => {});
    const tier = flag<number>({
      key: 'tier',
      source: defineSource({ provider: providerOf({}) }),
      type: 'number',
      options: [1, 2],
      defaultValue: 1,
      additionalOptions: false,
      decide: () => 3,
    });
    await expect(inRequest(() => tier())).resolves.toBe(1);
  });

  it('compares objects with keys in any order', async () => {
    const theme = flag({
      key: 'theme',
      source: defineSource({
        provider: providerOf({ theme: { b: 2, a: 1 } }),
      }),
      type: 'json',
      options: [{ value: { a: 1, b: 2 } }, { value: null }],
      defaultValue: null,
      additionalOptions: false,
    });
    await expect(inRequest(() => theme())).resolves.toEqual({ b: 2, a: 1 });
  });

  it('applies an override which is an option, and ignores one which is not', async () => {
    vi.stubEnv('FLAGS_SECRET', secret);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const flagOf = checkout({ checkout: 'control' });

    const express = await encryptOverrides({ checkout: 'express' }, secret);
    await expect(
      inRequest(() => flagOf(), `flag-overrides=${express}`),
    ).resolves.toBe('express');

    const turbo = await encryptOverrides({ checkout: 'turbo' }, secret);
    await expect(
      inRequest(() => flagOf(), `flag-overrides=${turbo}`),
    ).resolves.toBe('control');
    expect(warn).toHaveBeenCalledWith(
      'flags: Ignoring the override. The flag "checkout" has additionalOptions: false, but "turbo" is not one of its options.',
    );
  });

  it('returns the defaultValue for a precomputed value which is not an option', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const flagOf = checkout({});
    // e.g. a code from before "turbo" was removed from the options
    const turbo = await serialize([flagOf], ['turbo'], secret);
    const express = await serialize([flagOf], ['express'], secret);

    await expect(flagOf(express, [flagOf], secret)).resolves.toBe('express');
    await expect(flagOf(turbo, [flagOf], secret)).resolves.toBe('control');
    expect(warn).toHaveBeenCalledWith(
      'flags: Flag "checkout" is falling back to its defaultValue. The flag "checkout" has additionalOptions: false, but "turbo" is not one of its options.',
    );
  });

  it('needs options, and a defaultValue which is one of them', () => {
    const source = defineSource({ provider: providerOf({}) });
    expect(() =>
      flag({ key: 'a', source, type: 'string', additionalOptions: false }),
    ).toThrow(
      'flags: Flag "a" has additionalOptions: false, so it needs options: its value is always one of them.',
    );
    expect(() =>
      flag({
        key: 'a',
        source,
        type: 'string',
        options: ['x'],
        defaultValue: 'y',
        additionalOptions: false,
      }),
    ).toThrow(
      'flags: Flag "a" has additionalOptions: false, so its defaultValue must be one of its options.',
    );
  });

  it('gives the type of the value with FlagValue', () => {
    const flagOf = checkout({});
    expectTypeOf<FlagValue<typeof flagOf>>().toEqualTypeOf<
      'control' | 'express'
    >();
    const plain = flag({
      key: 'plain',
      source: defineSource({ provider: providerOf({}) }),
    });
    expectTypeOf<FlagValue<typeof plain>>().toEqualTypeOf<
      boolean | string | number
    >();
  });
});

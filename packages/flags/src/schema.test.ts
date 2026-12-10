import { afterEach, describe, expect, it, vi } from 'vitest';
import { providerOf } from './__fixtures__/provider';
import { flag } from './flag';
import { encryptOverrides } from './lib/crypto';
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

describe('json flags with a schema', () => {
  const teamIds = (values: Record<string, unknown>) =>
    flag<string[]>({
      key: 'team-ids',
      source: defineSource({ provider: providerOf(values) }),
      type: 'json',
      schema: { type: 'array', items: { type: 'string' } },
      defaultValue: ['vercelians'],
    });

  it('returns a value of the provider which fits the schema', async () => {
    const flagOf = teamIds({ 'team-ids': ['a', 'b'] });
    await expect(inRequest(() => flagOf())).resolves.toEqual(['a', 'b']);
    expect(flagOf.schema).toEqual({
      type: 'array',
      items: { type: 'string' },
    });
  });

  it('returns the defaultValue for a value which does not fit', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubEnv('NODE_ENV', 'production');
    const flagOf = teamIds({ 'team-ids': ['a', 2] });

    await expect(inRequest(() => flagOf())).resolves.toEqual(['vercelians']);
    expect(warn).toHaveBeenCalledWith(
      'flags: Flag "team-ids" is falling back to its defaultValue after catching the following error',
      expect.objectContaining({
        code: 'TYPE_MISMATCH',
        message:
          'flags: Could not evaluate flag "team-ids": The value of the flag "team-ids" does not fit its schema: the value at [1] must be string, but it is 2.',
      }),
    );
  });

  it('ignores an override which does not fit', async () => {
    vi.stubEnv('FLAGS_SECRET', secret);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const flagOf = teamIds({ 'team-ids': ['a'] });

    const overrides = await encryptOverrides({ 'team-ids': 'all' }, secret);
    await expect(
      inRequest(() => flagOf(), `flag-overrides=${overrides}`),
    ).resolves.toEqual(['a']);
    expect(warn).toHaveBeenCalledWith(
      'flags: Ignoring the override. The value of the flag "team-ids" does not fit its schema: the value must be array, but it is "all".',
    );
  });

  it('checks the schema, the type and the values when the flag is declared', () => {
    const source = defineSource({ provider: providerOf({}) });
    expect(() =>
      flag({ key: 'a', source, type: 'string', schema: { type: 'string' } }),
    ).toThrow(
      'flags: Flag "a" has a schema, but the type string. A schema is for flags of the type json.',
    );
    expect(() =>
      flag({
        key: 'a',
        source,
        type: 'json',
        schema: { type: 'string', minLength: 1 } as never,
      }),
    ).toThrow(
      'flags: The schema of flag "a" is not valid: the schema has the keyword "minLength"',
    );
    expect(() =>
      flag({
        key: 'a',
        source,
        type: 'json',
        schema: { enum: ['x', null] },
        defaultValue: 'y',
      }),
    ).toThrow(
      'flags: The defaultValue of flag "a" does not fit its schema: the value must be one of ["x",null], but it is "y".',
    );
    expect(() =>
      flag({
        key: 'a',
        source,
        type: 'json',
        schema: { enum: ['x', null] },
        options: ['x', 'z'],
      }),
    ).toThrow(
      'flags: An option of flag "a" does not fit its schema: the value must be one of ["x",null], but it is "z".',
    );
  });
});

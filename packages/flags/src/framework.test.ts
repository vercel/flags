import { expect, it, vi } from 'vitest';
import { dedupe, evaluate, flag, precompute } from '.';

it('uses explicit requests without registration and isolates concurrent calls', async () => {
  const read = vi.fn(async (value: string) => value);
  const once = dedupe(read);
  const nested = flag<string>({
    key: 'nested',
    decide: ({ headers }) => headers.get('x-user') ?? 'unknown',
  });
  const user = flag<string>({
    key: 'user',
    decide: async ({ headers }) => {
      const value = headers.get('x-user') ?? 'unknown';
      expect(await nested()).toBe(value);
      await once(value);
      return once(value);
    },
  });
  const a = new Request('https://example.com', { headers: { 'x-user': 'a' } });
  const b = new Request('https://example.com', { headers: { 'x-user': 'b' } });
  expect(await Promise.all([user(a), evaluate([user], b)])).toEqual([
    'a',
    ['b'],
  ]);
  expect(read).toHaveBeenCalledTimes(2);
  const secret = 'a'.repeat(43);
  const code = await precompute([user], a, secret);
  expect(await user(code, [user], secret)).toBe('a');
  await expect(user()).rejects.toThrow('Pass a request');
});

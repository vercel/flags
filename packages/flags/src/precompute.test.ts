import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { codeSource } from './__fixtures__/provider';
import {
  deserialize,
  type Flag,
  flag,
  generatePermutations,
  getPrecomputed,
  precompute,
  serialize,
} from './index';
import type { JsonValue } from './types';

/**
 * Helper function to assert the generated permutations.
 *
 * @param group the group of flags to generate permutations for
 * @param expected the expected permutations
 */
async function expectPermutations(
  group: Flag<unknown, unknown>[],
  expected: unknown[],
  filter?: ((permutation: Record<string, JsonValue>) => boolean) | null,
) {
  const permutationsPromise = generatePermutations(group, filter);
  await expect(permutationsPromise).resolves.toHaveLength(expected.length);

  const permutations = await permutationsPromise;
  await expect(
    Promise.all(permutations.map((p) => deserialize(group, p))),
  ).resolves.toEqual(expected);
}

describe('generatePermutations', () => {
  describe('when flags array is empty', () => {
    it('should return a single __no_flags__ permutation', async () => {
      process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');

      const result = await generatePermutations([]);
      expect(result).toEqual(['__no_flags__']);
    });
  });

  describe('when flag declares no options', () => {
    it('should infer boolean options', async () => {
      process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');

      const flagA = flag<boolean>({
        source: codeSource,
        key: 'a',
        decide: () => false,
      });
      await expectPermutations([flagA], [{ a: false }, { a: true }]);
    });
  });

  describe('when flag declares empty options', () => {
    it('should not infer any options', async () => {
      process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');

      const flagA = flag<boolean>({
        source: codeSource,
        key: 'a',
        decide: () => false,
        options: [],
      });
      await expectPermutations([flagA], []);
    });
  });

  describe('when flag declares options', () => {
    it('should generate permutations', async () => {
      process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');

      const flagA = flag<string>({
        source: codeSource,
        type: 'string',
        key: 'a',
        decide: () => 'two',
        options: ['one', 'two', 'three'],
      });

      await expectPermutations(
        [flagA],
        [{ a: 'one' }, { a: 'two' }, { a: 'three' }],
      );
    });
  });

  describe('when flag declares options with a filter', () => {
    it('should generate permutations', async () => {
      process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');

      const flagA = flag<string>({
        source: codeSource,
        type: 'string',
        key: 'a',
        decide: () => 'two',
        options: ['one', 'two', 'three'],
      });

      await expectPermutations(
        [flagA],
        [{ a: 'two' }],
        // the filter passed to generatePermutations()
        (permutation) => permutation.a === 'two',
      );
    });
  });

  describe('multiple flags with inferred options', () => {
    it('should generate permutations', async () => {
      process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');

      const flagA = flag<boolean>({
        source: codeSource,
        key: 'a',
        decide: () => false,
      });

      const flagB = flag<boolean>({
        source: codeSource,
        key: 'b',
        decide: () => false,
      });

      await expectPermutations(
        [flagA, flagB],
        [
          { a: false, b: false },
          { a: true, b: false },
          { a: false, b: true },
          { a: true, b: true },
        ],
      );
    });
  });

  describe('multiple flags with a mix of inferred and declared options', () => {
    it('should generate permutations', async () => {
      process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');

      const flagA = flag<boolean>({
        source: codeSource,
        key: 'a',
        decide: () => false,
      });

      const flagB = flag<boolean>({
        source: codeSource,
        key: 'b',
        decide: () => false,
      });

      const flagC = flag<string>({
        source: codeSource,
        type: 'string',
        key: 'c',
        decide: () => 'two',
        options: ['one', 'two', 'three'],
      });

      await expectPermutations(
        [flagA, flagB, flagC],
        [
          { a: false, b: false, c: 'one' },
          { a: true, b: false, c: 'one' },
          { a: false, b: true, c: 'one' },
          { a: true, b: true, c: 'one' },

          { a: false, b: false, c: 'two' },
          { a: true, b: false, c: 'two' },
          { a: false, b: true, c: 'two' },
          { a: true, b: true, c: 'two' },

          { a: false, b: false, c: 'three' },
          { a: true, b: false, c: 'three' },
          { a: false, b: true, c: 'three' },
          { a: true, b: true, c: 'three' },
        ],
      );
    });
  });

  describe('multiple flags with a mix of inferred and declared options, filtered', () => {
    it('should generate permutations', async () => {
      process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');

      const flagA = flag<boolean>({
        source: codeSource,
        key: 'a',
        decide: () => false,
      });

      const flagB = flag<boolean>({
        source: codeSource,
        key: 'b',
        decide: () => false,
      });

      const flagC = flag<string>({
        source: codeSource,
        type: 'string',
        key: 'c',
        decide: () => 'two',
        options: ['one', 'two', 'three'],
      });

      await expectPermutations(
        [flagA, flagB, flagC],
        [
          { a: false, b: true, c: 'two' },
          { a: true, b: true, c: 'two' },
        ],
        (permutation) => permutation.c === 'two' && permutation.b,
      );
    });
  });
});

describe('precompute', () => {
  it('should return __no_flags__ for an empty flags array', async () => {
    const result = await precompute([] as const);
    expect(result).toBe('__no_flags__');
  });
});

describe('deserialize', () => {
  it('should return the precomputed value', async () => {
    process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');

    const flagA = flag<boolean>({
      source: codeSource,
      key: 'a',
      decide: () => true,
    });
    const code = await serialize([flagA], [true]);
    await expect(deserialize([flagA], code)).resolves.toEqual({ a: true });
  });

  it('should return an empty object for an empty group and __no_flags__ code', async () => {
    process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');
    await expect(deserialize([], '__no_flags__')).resolves.toEqual({});
  });

  it('should reject an empty-group code with a non-empty group', async () => {
    process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');

    const flagA = flag<boolean>({
      source: codeSource,
      key: 'a',
      decide: () => true,
    });
    await expect(deserialize([flagA], '__no_flags__')).rejects.toThrow(
      'Received a code for an empty flags array, but the flags array is not empty',
    );
  });

  it('should reject a non-empty-group code with an empty group', async () => {
    process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');

    const flagA = flag<boolean>({
      source: codeSource,
      key: 'a',
      decide: () => true,
    });
    const code = await serialize([flagA], [true]);
    await expect(deserialize([], code)).rejects.toThrow(
      'Received a code for a non-empty flags array, but the flags array is empty',
    );
  });
});

describe('getPrecomputed', () => {
  it('should return the precomputed value', async () => {
    process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');

    const flagA = flag<boolean>({
      source: codeSource,
      key: 'a',
      decide: () => true,
    });
    const flagB = flag<boolean>({
      source: codeSource,
      key: 'b',
      decide: () => false,
    });

    const group = [flagA, flagB];
    const code = await serialize(group, [true, false]);
    await expect(getPrecomputed(flagA, group, code)).resolves.toBe(true);
  });

  it('should warn when called with __no_flags__ code', async () => {
    process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const flagA = flag<boolean>({
      source: codeSource,
      key: 'a',
      decide: () => true,
    });
    const result = await getPrecomputed(flagA, [], '__no_flags__');

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('empty flags array'),
    );
    expect(result).toBeUndefined();

    warnSpy.mockRestore();
  });

  it('should warn when called with __no_flags__ code and an array of flags', async () => {
    process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const flagA = flag<boolean>({
      source: codeSource,
      key: 'a',
      decide: () => true,
    });
    const result = await getPrecomputed([flagA], [], '__no_flags__');

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('empty flags array'),
    );
    expect(result).toEqual([undefined]);

    warnSpy.mockRestore();
  });

  it('should reject when an empty-group code is used with a non-empty group', async () => {
    process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');

    const flagA = flag<boolean>({
      source: codeSource,
      key: 'a',
      decide: () => true,
    });
    await expect(
      getPrecomputed(flagA, [flagA], '__no_flags__'),
    ).rejects.toThrow(
      'Received a code for an empty flags array, but the flags array is not empty',
    );
  });

  it('should reject when an empty-group code is used with a non-empty group of flags', async () => {
    process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');

    const flagA = flag<boolean>({
      source: codeSource,
      key: 'a',
      decide: () => true,
    });
    await expect(
      getPrecomputed([flagA], [flagA], '__no_flags__'),
    ).rejects.toThrow(
      'Received a code for an empty flags array, but the flags array is not empty',
    );
  });

  it('should warn when flag is not part of precomputed flags', async () => {
    process.env.FLAGS_SECRET = crypto.randomBytes(32).toString('base64url');
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    const flagA = flag<boolean>({
      source: codeSource,
      key: 'a',
      decide: () => true,
    });
    const flagB = flag<boolean>({
      source: codeSource,
      key: 'b',
      decide: () => false,
    });

    const group = [flagA];
    const code = await serialize(group, [true]);
    const result = await getPrecomputed(flagB, group, code);

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('not part of the precomputed flags'),
    );
    expect(result).toBeUndefined();

    warnSpy.mockRestore();
  });
});

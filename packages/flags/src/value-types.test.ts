import { TypedInMemoryProvider } from '@openfeature/server-sdk';
import { base64url } from 'jose';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  expectTypeOf,
  it,
  vi,
} from 'vitest';
import { evaluateFlags as evaluate } from './flag-evaluation';

import { encryptOverrides } from './lib/crypto';
import type { Provider } from './provider-types';
import { runtime } from './runtime';
import { defineSource } from './source';
import type { FlagObjectValue } from './value-types';
import '../test/without-framework';

const flagValues = {
  'banner-text': {
    variants: { welcome: 'Welcome', sale: 'Sale!' },
    defaultVariant: 'sale',
    disabled: false,
  },
  'max-items': {
    variants: { few: 3, many: 10 },
    defaultVariant: 'many',
    disabled: false,
  },
  checkout: {
    variants: { control: 'control', express: 'express', new: 'one-click' },
    defaultVariant: 'express',
    disabled: false,
  },
  'unknown-checkout': {
    variants: { future: 'future-variant' },
    defaultVariant: 'future',
    disabled: false,
  },
  theme: {
    variants: { blue: { color: 'blue' }, red: { color: 'red' } },
    defaultVariant: 'red',
    disabled: false,
  },
  'summer-sale': {
    variants: { on: true, off: false },
    defaultVariant: 'on',
    disabled: false,
  },
} as const;

const source = () =>
  defineSource({
    provider: new TypedInMemoryProvider(flagValues),
    project: { system: 'in-memory' },
  });

let errors: string[];
let warnings: string[];

beforeEach(() => {
  runtime.reset();
  errors = [];
  warnings = [];
  vi.spyOn(console, 'error').mockImplementation((m) => {
    errors.push(String(m));
  });
  vi.spyOn(console, 'warn').mockImplementation((m) => {
    warnings.push(String(m));
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('flag value types', () => {
  it('is a boolean without a type', async () => {
    const flag = source().bindFlag('summer-sale');

    expect(flag.type).toBe('boolean');
    await expect(flag()).resolves.toBe(true);
    expectTypeOf(flag).returns.resolves.toEqualTypeOf<boolean>();
  });

  it('evaluates a string flag', async () => {
    const flag = source().bindFlag('banner-text', {
      type: 'string',
    });

    await expect(flag()).resolves.toBe('Sale!');
    expectTypeOf(flag).returns.resolves.toEqualTypeOf<string>();
  });

  it('evaluates a number flag', async () => {
    const flag = source().bindFlag('max-items', {
      type: 'number',
      defaultValue: 5,
    });

    await expect(flag()).resolves.toBe(10);
    expectTypeOf(flag).returns.resolves.toEqualTypeOf<number>();
  });

  it('evaluates an object flag', async () => {
    const flag = source().bindFlag('theme', {
      type: 'object',
    });

    await expect(flag()).resolves.toEqual({ color: 'red' });
    expectTypeOf(flag).returns.resolves.toEqualTypeOf<FlagObjectValue>();
  });

  it('gives an object flag any JSON value, as resolveObjectEvaluation does', async () => {
    // e.g. a flag whose variants mix objects, null and strings
    let value: unknown = null;
    const provider: Provider = {
      metadata: { name: 'json' },
      resolveBooleanEvaluation: async () => ({ value: false }),
      resolveObjectEvaluation: async () => ({ value: value as never }),
    };
    const flag = defineSource({
      provider,
      project: { system: 'in-memory' },
    }).bindFlag('settings', {
      type: 'object',
    });

    await expect(flag()).resolves.toBeNull();
    value = 'off';
    await expect(flag()).resolves.toBe('off');
    value = [1, 'two'];
    await expect(flag()).resolves.toEqual([1, 'two']);
    // A value which is not JSON still fails
    value = () => {};
    await expect(flag()).rejects.toMatchObject({ code: 'TYPE_MISMATCH' });
  });

  it('gives the types of the flags to evaluate', async () => {
    const c = source();
    const sale = c.bindFlag('summer-sale');
    const text = c.bindFlag('banner-text', {
      type: 'string',
    });
    const items = c.bindFlag('max-items', {
      type: 'number',
    });

    const values = await evaluate([sale, text, items]);
    expect(values).toEqual([true, 'Sale!', 10]);
    expectTypeOf(values).toEqualTypeOf<[boolean, string, number]>();
    expectTypeOf(await evaluate(text)).toEqualTypeOf<string>();
    expectTypeOf(
      await evaluate({ key: 'max-items', type: 'number', source: c }),
    ).toEqualTypeOf<number>();
  });

  describe('options', () => {
    it('makes the type the union of the options and of other strings', async () => {
      const flag = source().bindFlag('checkout', {
        type: 'string',
        options: ['control', 'express', 'one-click'],
        defaultValue: 'control',
      });

      await expect(flag()).resolves.toBe('express');
      // A provider can return a value which the code does not know yet
      expectTypeOf(flag).returns.resolves.toEqualTypeOf<
        'control' | 'express' | 'one-click' | (string & {})
      >();
    });

    it('accepts options with labels, and keeps them on the flag', () => {
      const flag = source().bindFlag('checkout', {
        type: 'string',
        options: [
          { value: 'control', label: 'Control' },
          { value: 'express', label: 'Express checkout' },
        ],
      });

      expect(flag.options).toEqual([
        { value: 'control', label: 'Control' },
        { value: 'express', label: 'Express checkout' },
      ]);
      expectTypeOf(flag).returns.resolves.toEqualTypeOf<
        'control' | 'express' | (string & {})
      >();
    });

    it('gives options of plain values as objects with a value', () => {
      const flag = source().bindFlag('summer-sale', {
        options: [true, false],
      });

      expect(flag.options).toEqual([{ value: true }, { value: false }]);
    });

    it('returns a value which is not one of the options', async () => {
      // e.g. a variant which the system added after the deployment
      const flag = source().bindFlag('unknown-checkout', {
        type: 'string',
        options: ['control', 'express'],
        defaultValue: 'control',
      });

      await expect(flag()).resolves.toBe('future-variant');
      expect(errors).toEqual([]);
    });

    it('compares object options by their content', async () => {
      const flag = source().bindFlag('theme', {
        type: 'object',
        options: [{ value: { color: 'blue' } }, { value: { color: 'red' } }],
      });

      await expect(flag()).resolves.toEqual({ color: 'red' });
    });

    it('requires objects with a value for object flags', () => {
      expect(() =>
        source().bindFlag('theme', {
          type: 'object',
          // @ts-expect-error an object flag needs { value }
          options: [{ color: 'blue' }],
        }),
      ).toThrow(
        'flags: The options of flag "theme" must be objects with a value, e.g. { value: { color: \'blue\' } }, because the flag has the type object.',
      );
    });
  });

  describe('errors', () => {
    it('fails for a value of a different type', async () => {
      // A provider which does not examine the type itself
      const provider: Provider = {
        metadata: { name: 'test' },
        resolveBooleanEvaluation: async () => ({ value: true }),
        resolveNumberEvaluation: async () => ({
          value: 'many' as unknown as number,
        }),
      };
      const flag = defineSource({
        provider,
        project: { system: 'in-memory' },
      }).bindFlag('max-items', {
        type: 'number',
        defaultValue: 0,
      });

      await expect(flag()).resolves.toBe(0);
      expect(errors).toEqual([
        'flags: Could not evaluate flag "max-items": Expected a number, got string. Returned the default value: 0.',
      ]);
    });

    it('uses the error code when the error of the provider has no message', async () => {
      // TypedInMemoryProvider examines the type itself, without a message
      const flag = source().bindFlag('banner-text', {
        type: 'number',
      });

      await expect(flag()).rejects.toMatchObject({
        code: 'TYPE_MISMATCH',
        message: 'flags: Could not evaluate flag "banner-text": TYPE_MISMATCH',
      });
    });

    it('fails for a provider which does not support the type', async () => {
      const onlyBoolean: Provider = {
        metadata: { name: 'only-boolean' },
        resolveBooleanEvaluation: async () => ({ value: true }),
      };
      const flag = defineSource({
        provider: onlyBoolean,
        project: { system: 'in-memory' },
      }).bindFlag('a', {
        type: 'string',
      });

      await expect(flag()).rejects.toMatchObject({
        message:
          'flags: Could not evaluate flag "a": The provider "only-boolean" does not support string flags.',
      });
    });

    it('throws for a type which does not exist', () => {
      expect(() =>
        source().bindFlag('a', {
          // @ts-expect-error not a type
          type: 'date',
        }),
      ).toThrow(
        'flags: The type of flag "a" must be boolean, string, number or object.',
      );
    });
  });

  describe('the placeholder without defaultValue', () => {
    it.each([
      ['boolean', false],
      ['string', ''],
      ['number', 0],
      ['object', {}],
    ] as const)('is %s for %s flags', async (type, placeholder) => {
      const resolve = vi.fn(async () => ({ value: placeholder }));
      const provider: Provider = {
        metadata: { name: 'test' },
        resolveBooleanEvaluation: resolve as never,
        resolveStringEvaluation: resolve as never,
        resolveNumberEvaluation: resolve as never,
        resolveObjectEvaluation: resolve as never,
      };
      await defineSource({
        provider,
        project: { system: 'in-memory' },
      }).bindFlag('a', {
        type,
      })();

      expect((resolve.mock.calls[0] as unknown[])[1]).toEqual(placeholder);
    });
  });

  describe('without a type', () => {
    it('warns about a defaultValue which is not a boolean', () => {
      source().bindFlag('banner-text', {
        // @ts-expect-error a flag without a type is a boolean
        defaultValue: 'Welcome',
      });

      expect(warnings).toEqual([
        'flags: The defaultValue of flag "banner-text" is not a boolean. Set type to use a different type.',
      ]);
    });

    it('warns about options which are not booleans', () => {
      source().bindFlag('checkout', {
        // @ts-expect-error a flag without a type is a boolean
        options: ['control', 'express'],
      });

      expect(warnings).toEqual([
        'flags: An option of flag "checkout" is not a boolean. Set type to use a different type.',
      ]);
    });
  });

  describe('type errors', () => {
    it('requires a defaultValue of the type', () => {
      void (() => {
        // @ts-expect-error a number flag needs a number
        source().bindFlag('a', { type: 'number', defaultValue: 'x' });
        // @ts-expect-error the options must have the type of the flag
        source().bindFlag('a', { type: 'number', options: ['a'] });
      });
    });

    it('warns at runtime about a defaultValue which is not an option', () => {
      // A provider can return other values, so this is no type error
      source().bindFlag('a', {
        type: 'string',
        options: ['a', 'b'],
        defaultValue: 'c',
      });

      expect(warnings).toEqual([
        'flags: The defaultValue of flag "a" is not one of its options.',
      ]);
    });
  });

  describe('overrides', () => {
    const secret = base64url.encode(crypto.getRandomValues(new Uint8Array(32)));

    async function withOverride(
      overrides: Record<string, unknown>,
      evaluateFlag: () => Promise<unknown>,
    ) {
      vi.stubEnv('FLAGS_SECRET', secret);
      const token = await encryptOverrides(overrides as never, secret);
      return runtime.onInvoke(
        new Request('https://shop.example', {
          headers: { cookie: `flag-overrides=${token}` },
        }),
        evaluateFlag,
      );
    }

    it('accepts an override of the type', async () => {
      const flag = source().bindFlag('banner-text', {
        type: 'string',
      });

      await expect(
        withOverride({ 'banner-text': 'Override' }, () => flag()),
      ).resolves.toBe('Override');
    });

    it('ignores an override of a different type', async () => {
      const flag = source().bindFlag('max-items', {
        type: 'number',
      });

      await expect(
        withOverride({ 'max-items': 'many' }, () => flag()),
      ).resolves.toBe(10);
      expect(warnings).toEqual([
        'flags: The override of flag "max-items" was ignored, because it is not a number.',
      ]);
    });

    it('accepts an override which is not one of the options', async () => {
      const flag = source().bindFlag('checkout', {
        type: 'string',
        options: ['control', 'express', 'one-click'],
      });

      await expect(
        withOverride({ checkout: 'unknown' }, () => flag()),
      ).resolves.toBe('unknown');
      expect(warnings).toEqual([]);
    });
  });
});

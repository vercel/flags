import { describe, expect, it } from 'vitest';
import { inputKey } from './input-key';

describe('inputKey', () => {
  it('gives no input the empty key', () => {
    expect(inputKey(undefined)).toBe('');
  });

  it('gives the same plain data the same key, whatever the order of the keys', () => {
    expect(inputKey({ slug: 'a', page: { n: 1, m: [true, null] } })).toBe(
      inputKey({ page: { m: [true, null], n: 1 }, slug: 'a' }),
    );
  });

  it('gives different plain data different keys', () => {
    const inputs = [
      null,
      'null',
      0,
      '0',
      1n,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      true,
      'true',
      [],
      {},
      [undefined],
      [null],
      { a: 1 },
      { a: '1' },
      { a: [1] },
      Object.create(null),
    ];
    const keys = inputs.map(inputKey);
    // {} and Object.create(null) are the same plain data
    expect(new Set(keys).size).toBe(inputs.length - 1);
  });

  it('leaves out properties whose value is undefined, as JSON does', () => {
    expect(inputKey({ a: 1, b: undefined })).toBe(inputKey({ a: 1 }));
  });

  it('compares other objects by identity', () => {
    class Page {
      constructor(readonly slug: string) {}
    }
    const page = new Page('a');
    const fn = () => {};

    expect(inputKey(page)).toBe(inputKey(page));
    expect(inputKey(page)).not.toBe(inputKey(new Page('a')));
    expect(inputKey({ page })).not.toBe(inputKey({ page }));
    expect(inputKey(fn)).toBe(inputKey(fn));
    expect(inputKey(new Date(0))).not.toBe(inputKey(new Date(0)));
  });

  it('compares an input with a cycle by identity', () => {
    const input: Record<string, unknown> = {};
    input.self = input;

    expect(inputKey(input)).toBe(inputKey(input));
    expect(inputKey(input)).not.toBe(inputKey({ self: {} }));
  });

  it('gives shared plain data which is not a cycle the same key', () => {
    const shared = { n: 1 };
    expect(inputKey({ a: shared, b: shared })).toBe(
      inputKey({ a: { n: 1 }, b: { n: 1 } }),
    );
  });

  it('never caches a symbol', () => {
    const symbol = Symbol('a');
    expect(inputKey(symbol)).not.toBe(inputKey(symbol));
  });
});

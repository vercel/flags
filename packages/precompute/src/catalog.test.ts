import { describe, expect, it } from 'vitest';
import { catalogFor, decode, encode } from './catalog';

describe('variant tables', () => {
  const catalog = {
    pricing: {
      parents: [],
      resolverNeedsParent: false,
      entries: catalogFor('pricing', [
        { market: 'DE', sale: false },
        { market: 'US', sale: true },
      ]),
    },
  };

  it('matches the complete object independently of property order', () => {
    const value = { sale: true, market: 'US' };
    expect(
      decode(catalog, 'pricing', encode(catalog, 'pricing', value)),
    ).toEqual(value);
    expect(() =>
      encode(catalog, 'pricing', { market: 'DE', sale: true }),
    ).toThrow(/missing/);
  });

  it('rejects ambiguous declarations', () => {
    expect(() => catalogFor('pricing', [])).toThrow(/non-empty/);
    expect(() =>
      catalogFor('pricing', [
        { x: 1, y: 2 },
        { y: 2, x: 1 },
      ]),
    ).toThrow(/Duplicate/);
    for (const value of [undefined, NaN, Infinity, () => false, new Date()]) {
      expect(() => catalogFor('pricing', [{ value }])).toThrow(/JSON/);
    }
  });

  it('does not accept a different encoding of the same index', () => {
    for (const value of [
      'flg~1~02',
      'flg~1~01',
      'flg~1~0!',
      'flg~2~0',
      'flg~1~2',
      undefined,
    ]) {
      expect(decode(catalog, 'pricing', value)).toBeUndefined();
    }
  });
});

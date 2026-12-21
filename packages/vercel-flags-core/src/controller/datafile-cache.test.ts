import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatafileInput } from '../types';
import { computeSnapshotTag } from '../utils/snapshot-tag';
import type { CacheFetch } from './datafile-cache';
import { DatafileCache } from './datafile-cache';
import type { TaggedData } from './tagged-data';

function response(overrides: Partial<DatafileInput> = {}): DatafileInput {
  return {
    definitions: {},
    segments: {},
    projectId: 'prj_test',
    environment: 'production',
    configUpdatedAt: 1,
    ...overrides,
  };
}

function data(_origin: TaggedData['_origin'] = 'provided'): TaggedData {
  return { ...response(), _origin };
}

const unexpectedFetch: CacheFetch = async () => {
  throw new Error('Unexpected cache fetch');
};

let errorSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000);
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  try {
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  } finally {
    vi.restoreAllMocks();
    vi.useRealTimers();
  }
});

describe('DatafileCache', () => {
  describe('freshness age', () => {
    it.each([
      undefined,
      500,
    ])('resets age without changing stored fetchedAt %s or data', (fetchedAt) => {
      const cache = new DatafileCache(unexpectedFetch);
      const original = Object.freeze({ ...data('bundled'), fetchedAt });
      cache.seed(original);
      vi.setSystemTime(2_000);
      cache.resetAge();
      expect(cache.ageMs).toBe(0);
      expect(cache.read()).toBe(original);
      expect(original.fetchedAt).toBe(fetchedAt);
      expect(original._origin).toBe('bundled');
      vi.setSystemTime(2_100);
      expect(cache.ageMs).toBe(100);
    });

    it.each([
      0, 100,
    ])('preserves the first failure and deadline when resetting age with SIE %s, including after expiry', (staleIfErrorMs) => {
      const cache = new DatafileCache(unexpectedFetch, staleIfErrorMs);
      const original = Object.freeze({ ...data(), fetchedAt: 500 });
      cache.seed(original);
      const firstError = new Error('first outage');
      cache.fail(firstError);
      vi.setSystemTime(1_050);
      cache.resetAge();
      expect(cache.ageMs).toBe(0);
      if (staleIfErrorMs === 0) {
        expect(() => cache.read()).toThrow(firstError);
      } else {
        expect(cache.read()).toBe(original);
      }

      cache.fail(new Error('later outage'));
      vi.setSystemTime(1_100);
      cache.resetAge();
      expect(cache.ageMs).toBe(0);
      if (staleIfErrorMs === 0) {
        expect(() => cache.read()).toThrow(firstError);
      } else {
        expect(cache.read()).toBe(original);
      }

      vi.setSystemTime(1_101);
      expect(() => cache.read()).toThrow(firstError);
      cache.resetAge();
      expect(cache.ageMs).toBe(0);
      expect(() => cache.read()).toThrow(firstError);
      expect(original.fetchedAt).toBe(500);
      vi.setSystemTime(1_200);
      expect(cache.ageMs).toBe(99);
      expect(() => cache.read()).toThrow(firstError);
    });

    it('does not establish age while empty or make a later unknown-age seed fresh', () => {
      const cache = new DatafileCache(unexpectedFetch);
      cache.resetAge();
      expect(cache.ageMs).toBe(Infinity);
      expect(cache.read()).toBeUndefined();
      vi.setSystemTime(1_100);
      const original = Object.freeze(data());
      cache.seed(original);
      expect(cache.ageMs).toBe(Infinity);
      expect(cache.read()).toBe(original);
    });

    it.each([
      0, 500, 1_000, 2_000,
    ])('restores age from persisted fetchedAt %s without changing storage', (fetchedAt) => {
      const cache = new DatafileCache(unexpectedFetch);
      const original = Object.freeze({ ...data(), fetchedAt });
      cache.seed(original);
      expect(cache.ageMs).toBe(Math.max(0, 1_000 - fetchedAt));
      expect(cache.read()).toBe(original);

      vi.setSystemTime(3_000);
      expect(cache.ageMs).toBe(3_000 - fetchedAt);
      expect(original.fetchedAt).toBe(fetchedAt);
    });

    it.each([
      undefined,
      -1,
      NaN,
      Infinity,
      -Infinity,
      '500',
      null,
    ])('treats invalid or missing fetchedAt %s as unknown age', (fetchedAt) => {
      const cache = new DatafileCache(unexpectedFetch);
      cache.updateFromSource(response(), 'fetched');
      expect(cache.ageMs).toBe(0);
      const original = Object.freeze({ ...data(), fetchedAt }) as TaggedData;
      cache.seed(original);
      expect(cache.ageMs).toBe(Infinity);
      vi.setSystemTime(2_000);
      expect(cache.ageMs).toBe(Infinity);
      expect(cache.read()).toBe(original);
      expect(original.fetchedAt).toBe(fetchedAt);
    });

    it.each([
      'configUpdatedAt',
      'revision',
    ] as const)('resets age on valid %s confirmation while retaining fetchedAt and origin', (version) => {
      const cache = new DatafileCache(unexpectedFetch);
      const original = Object.freeze({
        ...data('bundled'),
        revision: 42,
        fetchedAt: 500,
      });
      cache.seed(original);
      vi.setSystemTime(2_000);
      expect(cache.ageMs).toBe(1_500);
      expect(cache.tryConfirm(original, version)).toBe(true);
      expect(cache.ageMs).toBe(0);
      expect(cache.read()).toBe(original);
      expect(original.fetchedAt).toBe(500);
      expect(original._origin).toBe('bundled');
      vi.setSystemTime(2_100);
      expect(cache.ageMs).toBe(100);
    });

    it('clears storage, age, and the first failure', () => {
      const cache = new DatafileCache(unexpectedFetch, 100);
      cache.updateFromSource(response(), 'fetched');
      cache.fail(new Error('first outage'));
      vi.setSystemTime(1_050);
      expect(cache.ageMs).toBe(50);
      cache.clear();
      expect(cache.ageMs).toBe(Infinity);
      expect(cache.read()).toBeUndefined();
      expect(cache.tryConfirm(response())).toBe(false);
      expect(cache.ageMs).toBe(Infinity);
      const restored = Object.freeze({ ...data(), fetchedAt: 1_050 });
      cache.seed(restored);
      expect(cache.ageMs).toBe(0);
      vi.setSystemTime(1_101);
      expect(cache.ageMs).toBe(51);
      // A restarted cache starts without the previous deadline.
      expect(cache.read()).toBe(restored);
    });
  });

  it.each([
    0,
    100,
    Infinity,
  ])('returns undefined when empty with policy %s without fetching or confirming a failure', (staleIfErrorMs) => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('Unexpected fetch');
    });
    const cache = new DatafileCache(unexpectedFetch, staleIfErrorMs);
    expect(cache.hasData).toBe(false);
    expect(cache.ageMs).toBe(Infinity);
    expect(cache.revision).toBeUndefined();
    expect(cache.read()).toBeUndefined();

    const error = new Error('poll failed before data arrived');
    cache.fail(error);
    expect(cache.tryConfirm(response())).toBe(false);
    expect(cache.tryConfirm(response({ revision: 1 }), 'revision')).toBe(false);
    vi.setSystemTime(1_101);
    expect(cache.read()).toBeUndefined();
    const original = data();
    cache.seed(original);
    expect(cache.hasData).toBe(true);
    if (staleIfErrorMs === Infinity) {
      expect(cache.read()).toBe(original);
    } else {
      expect(() => cache.read()).toThrow(error);
    }
    expect(fetch).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stores data without an age-based expiry when no failure exists', () => {
    const cache = new DatafileCache(unexpectedFetch, 0);
    const original = data();
    expect(cache.seed(original)).toBeUndefined();
    expect(cache.read()).toBe(original);

    vi.setSystemTime(1_000_000);
    expect(cache.read()).toBe(original);
  });

  it('seeds and returns data through the serving boundary', () => {
    const cache = new DatafileCache(unexpectedFetch, 100);
    const original = data();
    expect(cache.seedAndRead(original)).toBe(original);

    const failure = new Error('first outage');
    cache.fail(failure);
    vi.setSystemTime(1_101);
    expect(() => cache.seedAndRead(data())).toThrow(failure);
    cache.clear();
    const restored = data();
    expect(cache.seedAndRead(restored)).toBe(restored);
  });

  it('starts the inclusive allowance at the first failure, not storage time', () => {
    const cache = new DatafileCache(unexpectedFetch, 100);
    const original = { ...data('poll'), revision: 42 };
    cache.seed(original);
    vi.setSystemTime(2_000);
    const firstError = new Error('first poll failed');
    cache.fail(firstError);
    expect(cache.read()).toBe(original);

    vi.setSystemTime(2_100);
    cache.fail(new Error('second poll failed'));
    expect(cache.read()).toBe(original);
    vi.setSystemTime(2_101);
    expect(() => cache.read()).toThrow(firstError);
    expect(cache.hasData).toBe(true);
    expect(cache.revision).toBe(42);
    expect(() => cache.read()).toThrow(firstError);
    cache.clear();
    expect(cache.hasData).toBe(false);
    expect(cache.revision).toBeUndefined();
    expect(cache.read()).toBeUndefined();
  });

  it.each([0, -1])('fails immediately with policy %s', (staleIfErrorMs) => {
    const cache = new DatafileCache(unexpectedFetch, staleIfErrorMs);
    const original = data();
    cache.seed(original);
    expect(cache.read()).toBe(original);
    const error = new Error('poll failed');
    cache.fail(error);
    expect(() => cache.read()).toThrow(error);

    vi.setSystemTime(1_000_000);
    expect(() => cache.read()).toThrow(error);
  });

  it.each([
    undefined,
    Infinity,
  ])('allows unlimited stale reads with policy %s', (staleIfErrorMs) => {
    const cache = new DatafileCache(unexpectedFetch, staleIfErrorMs);
    const original = data();
    cache.seed(original);
    cache.fail(new Error('poll failed'));
    expect(cache.read()).toBe(original);

    vi.setSystemTime(1_000_000);
    cache.fail(new Error('poll still failing'));
    expect(cache.read()).toBe(original);
  });

  it('does not clear or renew failure when seeding network data', () => {
    const cache = new DatafileCache(unexpectedFetch, 100);
    cache.seed(data('poll'));
    const error = new Error('poll failed');
    cache.fail(error);
    vi.setSystemTime(1_050);
    const replacement = data('poll');
    cache.seed(replacement);
    expect(cache.read()).toBe(replacement);
    vi.setSystemTime(1_101);
    expect(() => cache.read()).toThrow(error);
  });

  it.each([
    'provided',
    'bundled',
  ] as const)('restores %s seeds with a clean failure deadline after clear', (origin) => {
    const cache = new DatafileCache(unexpectedFetch, 100);
    const seed = data(origin);
    cache.seed(seed);
    cache.fail(new Error('first poll failed'));

    vi.setSystemTime(1_050);
    cache.clear();
    expect(cache.hasData).toBe(false);
    expect(cache.read()).toBeUndefined();
    expect(cache.tryConfirm(response())).toBe(false);
    cache.seed(seed);
    expect(cache.read()).toBe(seed);
    vi.setSystemTime(1_101);
    // The cleared deadline no longer applies; only a new failure starts one.
    expect(cache.read()).toBe(seed);
    const nextError = new Error('poll still failing');
    cache.fail(nextError);
    vi.setSystemTime(1_201);
    expect(cache.read()).toBe(seed);
    vi.setSystemTime(1_202);
    expect(() => cache.read()).toThrow(nextError);
  });

  it('clears failure on a matching raw source response without replacing data', () => {
    const cache = new DatafileCache(unexpectedFetch, 100);
    const original = data();
    cache.seed(original);
    const incoming = response();
    const firstError = new Error('first outage');
    cache.fail(firstError);
    vi.setSystemTime(2_000);
    expect(() => cache.read()).toThrow(firstError);

    expect(cache.tryConfirm(incoming)).toBe(true);
    expect(incoming).not.toHaveProperty('_origin');
    expect(cache.read()).toBe(original);

    const nextError = new Error('next outage');
    cache.fail(nextError);
    vi.setSystemTime(2_100);
    expect(cache.read()).toBe(original);
    vi.setSystemTime(2_101);
    expect(() => cache.read()).toThrow(nextError);
  });

  it.each([
    [1, 1],
    [1, '1'],
    ['1', 1],
    ['1', '1'],
    [0, '0'],
  ])('confirms equal finite versions (%s and %s)', (current, incoming) => {
    const cache = new DatafileCache(unexpectedFetch, 0);
    const original = { ...data(), configUpdatedAt: current };
    cache.seed(original);
    const error = new Error('poll failed');
    cache.fail(error);
    expect(() => cache.read()).toThrow(error);

    expect(cache.tryConfirm(response({ configUpdatedAt: incoming }))).toBe(
      true,
    );
    expect(cache.read()).toBe(original);
  });

  it.each([
    ['wrong project', { projectId: 'prj_other' }],
    ['wrong environment', { environment: 'preview' }],
    ['older version', { configUpdatedAt: 0 }],
    ['newer version', { configUpdatedAt: 2 }],
    ['missing version', { configUpdatedAt: undefined }],
    ['invalid version', { configUpdatedAt: 'invalid' }],
    ['NaN version', { configUpdatedAt: NaN }],
    ['string NaN version', { configUpdatedAt: 'NaN' }],
    ['infinite version', { configUpdatedAt: Infinity }],
    ['string infinite version', { configUpdatedAt: 'Infinity' }],
    ['negative infinite version', { configUpdatedAt: -Infinity }],
  ] satisfies [
    string,
    Partial<DatafileInput>,
  ][])('rejects %s without changing storage or the failure deadline', (_, overrides) => {
    const cache = new DatafileCache(unexpectedFetch, 100);
    const original = Object.freeze({ ...data(), fetchedAt: 500 });
    cache.seed(original);
    const error = new Error('first outage');
    cache.fail(error);
    vi.setSystemTime(1_050);

    expect(cache.tryConfirm(response(overrides))).toBe(false);
    expect(cache.ageMs).toBe(550);
    expect(cache.read()).toBe(original);
    vi.setSystemTime(1_100);
    expect(cache.read()).toBe(original);
    vi.setSystemTime(1_101);
    expect(() => cache.read()).toThrow(error);
    expect(cache.ageMs).toBe(601);
  });

  it.each([
    undefined,
    'invalid',
    NaN,
    'NaN',
    Infinity,
    'Infinity',
    -Infinity,
  ])('never confirms invalid current version %s, even for the same object', (configUpdatedAt) => {
    const cache = new DatafileCache(unexpectedFetch, 100);
    const original = { ...data(), configUpdatedAt };
    cache.seed(original);
    const error = new Error('poll failed');
    cache.fail(error);

    expect(cache.tryConfirm(response())).toBe(false);
    expect(cache.tryConfirm(response({ configUpdatedAt }))).toBe(false);
    expect(cache.tryConfirm(original)).toBe(false);
    expect(cache.ageMs).toBe(Infinity);
    expect(cache.read()).toBe(original);
    vi.setSystemTime(1_101);
    expect(() => cache.read()).toThrow(error);
  });

  describe.each([
    0, 100,
  ])('seed replacements with policy %s', (staleIfErrorMs) => {
    it.each([
      undefined,
      'invalid',
      NaN,
      Infinity,
    ])('retains failure when seeding a replacement with version %s', (configUpdatedAt) => {
      const cache = new DatafileCache(unexpectedFetch, staleIfErrorMs);
      cache.seed(data());
      const error = new Error('poll failed');
      cache.fail(error);
      vi.setSystemTime(1_050);
      const replacement = { ...data('poll'), configUpdatedAt };
      cache.seed(replacement);
      if (staleIfErrorMs === 0) {
        expect(() => cache.read()).toThrow(error);
      } else {
        expect(cache.read()).toBe(replacement);
      }
      vi.setSystemTime(1_100);
      if (staleIfErrorMs === 0) {
        expect(() => cache.read()).toThrow(error);
      } else {
        expect(cache.read()).toBe(replacement);
      }
      vi.setSystemTime(1_101);
      expect(() => cache.read()).toThrow(error);
    });
  });

  it('rejects an old response after storing a newer replacement', () => {
    const cache = new DatafileCache(unexpectedFetch, 100);
    cache.seed(data());
    const oldResponse = response();
    const replacement = { ...data('poll'), configUpdatedAt: 2 };
    cache.seed(replacement);
    const error = new Error('replacement outage');
    cache.fail(error);

    expect(cache.tryConfirm(oldResponse)).toBe(false);
    expect(cache.read()).toBe(replacement);
    vi.setSystemTime(1_101);
    expect(() => cache.read()).toThrow(error);
  });

  describe('revision confirmation', () => {
    it.each([
      0, 42,
    ])('confirms revision %s after expiry without replacing data and starts a fresh allowance', (revision) => {
      const cache = new DatafileCache(unexpectedFetch, 100);
      const original = Object.freeze({ ...data('bundled'), revision });
      cache.seed(original);
      expect(cache.read()).toBe(original);
      const incoming = Object.freeze({
        revision,
        projectId: 'prj_test',
        environment: 'production',
      });
      const firstError = new Error('first outage');
      cache.fail(firstError);
      vi.setSystemTime(2_000);
      expect(() => cache.read()).toThrow(firstError);
      expect(cache.hasData).toBe(true);
      expect(cache.revision).toBe(revision);

      expect(cache.tryConfirm(incoming)).toBe(false);
      expect(() => cache.read()).toThrow(firstError);
      expect(cache.tryConfirm(incoming, 'revision')).toBe(true);
      expect(cache.ageMs).toBe(0);
      expect(cache.read()).toBe(original);
      expect(original._origin).toBe('bundled');
      expect(incoming).toEqual({
        revision,
        projectId: 'prj_test',
        environment: 'production',
      });

      const nextError = new Error('second outage');
      cache.fail(nextError);
      vi.setSystemTime(2_100);
      expect(cache.read()).toBe(original);
      vi.setSystemTime(2_101);
      expect(() => cache.read()).toThrow(nextError);
      expect(cache.revision).toBe(revision);
    });

    it.each([
      ['wrong project', { projectId: 'prj_other' }],
      ['wrong environment', { environment: 'preview' }],
      ['older revision', { revision: 41 }],
      ['newer revision', { revision: 43 }],
      ['missing revision', { revision: undefined }],
      ['string revision', { revision: '42' }],
      ['malformed revision', { revision: 'invalid' }],
      ['null revision', { revision: null }],
      ['NaN revision', { revision: NaN }],
      ['infinite revision', { revision: Infinity }],
      ['negative infinite revision', { revision: -Infinity }],
    ])('rejects %s without replacing data or changing the failure deadline', (_, overrides) => {
      const cache = new DatafileCache(unexpectedFetch, 100);
      const original = Object.freeze({
        ...data('bundled'),
        revision: 42,
        fetchedAt: 500,
      });
      cache.seed(original);
      // Network payloads can contain malformed revisions despite the static type.
      const incoming = Object.freeze({
        configUpdatedAt: 1,
        revision: 42,
        projectId: 'prj_test',
        environment: 'production',
        ...overrides,
      }) as Parameters<DatafileCache['tryConfirm']>[0];
      const error = new Error('first outage');
      cache.fail(error);
      vi.setSystemTime(1_050);

      expect(cache.tryConfirm(incoming, 'revision')).toBe(false);
      expect(cache.ageMs).toBe(550);
      expect(cache.read()).toBe(original);
      vi.setSystemTime(1_100);
      expect(cache.read()).toBe(original);
      vi.setSystemTime(1_101);
      expect(() => cache.read()).toThrow(error);
      expect(cache.revision).toBe(42);
      expect(cache.tryConfirm(incoming, 'revision')).toBe(false);
      expect(cache.ageMs).toBe(601);
      expect(() => cache.read()).toThrow(error);

      expect(cache.tryConfirm(original, 'revision')).toBe(true);
      expect(cache.ageMs).toBe(0);
      expect(original.fetchedAt).toBe(500);
      expect(cache.read()).toBe(original);
    });

    it.each([
      undefined,
      '42',
      'invalid',
      null,
      NaN,
      Infinity,
      -Infinity,
    ])('never confirms invalid stored revision %s, even for the same object', (revision) => {
      const cache = new DatafileCache(unexpectedFetch, 100);
      const original = Object.freeze({
        ...data('bundled'),
        revision,
      }) as TaggedData;
      cache.seed(original);
      const error = new Error('outage');
      cache.fail(error);
      vi.setSystemTime(1_050);

      expect(cache.tryConfirm({ ...original, revision: 42 }, 'revision')).toBe(
        false,
      );
      expect(cache.tryConfirm(original, 'revision')).toBe(false);
      expect(cache.ageMs).toBe(Infinity);
      expect(cache.read()).toBe(original);
      vi.setSystemTime(1_101);
      expect(cache.tryConfirm(original, 'revision')).toBe(false);
      expect(() => cache.read()).toThrow(error);
      expect(cache.hasData).toBe(true);
    });
  });

  describe('updateFromSource', () => {
    it.each([
      'poll',
      'stream',
      'fetched',
    ] as const)('accepts the first %s response and clears a failure recorded while empty', (origin) => {
      const cache = new DatafileCache(unexpectedFetch, 0);
      cache.fail(new Error('failed before data arrived'));
      vi.setSystemTime(2_000);
      const incoming = response({ configUpdatedAt: NaN });
      const snapshot = { ...incoming };

      expect(cache.updateFromSource(incoming, origin)).toBeUndefined();
      expect(cache.ageMs).toBe(0);
      expect(cache.read()).not.toBe(incoming);
      expect(cache.read()).toEqual({
        ...snapshot,
        _origin: origin,
        fetchedAt: 2_000,
      });
      expect(incoming).toEqual(snapshot);
      expect(vi.getTimerCount()).toBe(0);
    });

    it.each([
      [1, 2],
      [1, '2'],
      ['1', 2],
      ['9', '10'],
      [1, undefined],
      [1, 'invalid'],
      [1, 'NaN'],
      [1, Infinity],
      [1, 'Infinity'],
      [undefined, 0],
      ['invalid', 0],
      ['NaN', 0],
      [undefined, undefined],
      ['invalid', 'invalid'],
      [undefined, NaN],
      [NaN, undefined],
      [NaN, 'invalid'],
      [-Infinity, 0],
      [Infinity, undefined],
    ])('accepts version %s → %s and automatically starts a fresh allowance on the next failure', (current, next) => {
      const cache = new DatafileCache(unexpectedFetch, 100);
      cache.seed({ ...data('bundled'), configUpdatedAt: current });
      const firstError = new Error('first outage');
      cache.fail(firstError);
      vi.setSystemTime(2_000);
      expect(() => cache.read()).toThrow(firstError);
      const incoming = response({ configUpdatedAt: next });
      const snapshot = { ...incoming };

      expect(cache.updateFromSource(incoming, 'poll')).toBeUndefined();
      expect(cache.ageMs).toBe(0);
      const accepted = cache.read();
      expect(accepted).not.toBe(incoming);
      expect(accepted).toEqual({
        ...snapshot,
        _origin: 'poll',
        fetchedAt: 2_000,
      });
      expect(incoming).toEqual(snapshot);
      expect(cache.read()?.definitions).toBe(incoming.definitions);

      const nextError = new Error('second outage');
      cache.fail(nextError);
      vi.setSystemTime(2_100);
      expect(cache.ageMs).toBe(100);
      expect(cache.read()).toBe(accepted);
      vi.setSystemTime(2_101);
      expect(() => cache.read()).toThrow(nextError);
    });

    it.each([
      { projectId: 'prj_other' },
      { environment: 'preview' },
    ])('preserves acceptance of a newer version despite mismatched identity %j', (overrides) => {
      const cache = new DatafileCache(unexpectedFetch, 0);
      cache.seed(data('bundled'));
      cache.fail(new Error('outage'));
      const incoming = response({ ...overrides, configUpdatedAt: 2 });

      cache.updateFromSource(incoming, 'stream');
      expect(cache.read()).not.toBe(incoming);
      expect(cache.read()).toEqual({
        ...incoming,
        _origin: 'stream',
        fetchedAt: 1_000,
      });
      expect(incoming).toEqual(response({ ...overrides, configUpdatedAt: 2 }));
    });

    it.each([
      [1, 1],
      [1, '1'],
      ['1', 1],
      ['1', '1'],
      [0, '0'],
      ['0', 0],
    ])('confirms equal finite versions %s and %s without tagging or replacing either object', (current, next) => {
      const cache = new DatafileCache(unexpectedFetch, 100);
      const original = Object.freeze({
        ...data('bundled'),
        configUpdatedAt: current,
        fetchedAt: 500,
      });
      cache.seed(original);
      const incoming = Object.freeze(response({ configUpdatedAt: next }));
      const snapshot = { ...incoming };
      const error = new Error('outage');
      cache.fail(error);
      vi.setSystemTime(1_101);
      expect(() => cache.read()).toThrow(error);

      expect(cache.updateFromSource(incoming, 'poll')).toBeUndefined();
      expect(cache.ageMs).toBe(0);
      expect(original.fetchedAt).toBe(500);
      expect(cache.read()).toBe(original);
      expect(original._origin).toBe('bundled');
      expect(incoming).toEqual(snapshot);
      expect(incoming).not.toHaveProperty('_origin');
    });

    it.each([
      'reused',
      'distinct',
    ])('confirms a %s tagged response without changing its origin', (kind) => {
      const cache = new DatafileCache(unexpectedFetch, 0);
      const original = Object.freeze(data('bundled'));
      cache.seed(original);
      const incoming =
        kind === 'reused' ? original : Object.freeze(data('provided'));
      const snapshot = { ...incoming };
      cache.fail(new Error('outage'));

      cache.updateFromSource(incoming, 'poll');
      expect(cache.read()).toBe(original);
      expect(original._origin).toBe('bundled');
      expect(incoming).toEqual(snapshot);
    });

    it.each([
      ['another project', { projectId: 'prj_other' }],
      ['another environment', { environment: 'preview' }],
    ])('replaces the stored data with a response for %s even if it is not newer', (_, overrides) => {
      const cache = new DatafileCache(unexpectedFetch, 100);
      const original = Object.freeze({
        ...data('bundled'),
        configUpdatedAt: 5,
        revision: 42,
      });
      cache.seed(original);
      expect(cache.differsInIdentity(response(overrides))).toBe(true);
      expect(cache.differsInIdentity(response())).toBe(false);

      const incoming = Object.freeze(
        response({ ...overrides, configUpdatedAt: 1, revision: 7 }),
      );
      cache.updateFromSource(incoming, 'stream');

      expect(cache.read()).toMatchObject({
        ...overrides,
        revision: 7,
        _origin: 'stream',
      });
      expect(cache.revision).toBe(7);
    });

    it('keeps requiring a newer version within the same identity', () => {
      const cache = new DatafileCache(unexpectedFetch, 100);
      const original = Object.freeze({
        ...data('bundled'),
        configUpdatedAt: 5,
      });
      cache.seed(original);
      cache.updateFromSource(response({ configUpdatedAt: 1 }), 'stream');
      expect(cache.read()).toBe(original);
    });

    describe.each([
      0, 100,
    ])('rejected responses with policy %s', (staleIfErrorMs) => {
      it.each([
        ['older version', { configUpdatedAt: 0 }],
        ['older numeric string', { configUpdatedAt: '0' }],
        ['numeric NaN', { configUpdatedAt: NaN }],
        ['negative Infinity', { configUpdatedAt: -Infinity }],
        ['string negative Infinity', { configUpdatedAt: '-Infinity' }],
      ] satisfies [
        string,
        Partial<DatafileInput>,
      ][])('keeps the stored data for %s but treats the response as recovery', (_, overrides) => {
        const cache = new DatafileCache(unexpectedFetch, staleIfErrorMs);
        const original = Object.freeze(data('bundled'));
        cache.seed(original);
        expect(cache.read()).toBe(original);
        const incoming = Object.freeze(response(overrides));
        const snapshot = { ...incoming };
        const error = new Error('first outage');
        cache.fail(error);
        vi.setSystemTime(1_050);
        if (staleIfErrorMs === 0) {
          expect(() => cache.read()).toThrow(error);
        }

        // The version guard rejects the data, but the response proves the source is reachable.
        expect(cache.updateFromSource(incoming, 'poll')).toBeUndefined();
        expect(cache.read()).toBe(original);
        expect(cache.ageMs).toBe(0);
        expect(original._origin).toBe('bundled');
        expect(incoming).toEqual(snapshot);
        expect(incoming).not.toHaveProperty('_origin');

        const nextError = new Error('repeated outage');
        cache.fail(nextError);
        if (staleIfErrorMs > 0) {
          vi.setSystemTime(1_050 + staleIfErrorMs);
          expect(cache.read()).toBe(original);
        }
        vi.setSystemTime(1_051 + staleIfErrorMs);
        expect(() => cache.read()).toThrow(nextError);
        expect(cache.tryConfirm(original)).toBe(true);
        expect(cache.read()).toBe(original);
      });

      it.each([
        [NaN, 1],
        [NaN, NaN],
        [Infinity, 1],
        [Infinity, Infinity],
        [Infinity, 'Infinity'],
        ['Infinity', Infinity],
        [-Infinity, -Infinity],
        [-Infinity, '-Infinity'],
      ])('recovers from a rejected response with nonfinite current version %s and incoming version %s without replacing data', (current, next) => {
        const cache = new DatafileCache(unexpectedFetch, staleIfErrorMs);
        const original = Object.freeze({
          ...data('bundled'),
          configUpdatedAt: current,
        });
        cache.seed(original);
        expect(cache.read()).toBe(original);
        const incoming = Object.freeze(response({ configUpdatedAt: next }));
        const snapshot = { ...incoming };
        const error = new Error('first outage');
        cache.fail(error);
        vi.setSystemTime(1_050);

        cache.updateFromSource(incoming, 'poll');
        cache.updateFromSource(original, 'poll');
        expect(cache.read()).toBe(original);
        expect(cache.ageMs).toBe(0);
        expect(original._origin).toBe('bundled');
        expect(incoming).toEqual(snapshot);
        expect(incoming).not.toHaveProperty('_origin');
        vi.setSystemTime(1_101 + staleIfErrorMs);
        expect(cache.read()).toBe(original);
      });

      it('keeps an accepted replacement after an old response while renewing its freshness', () => {
        const cache = new DatafileCache(unexpectedFetch, staleIfErrorMs);
        const oldResponse = Object.freeze(data('bundled'));
        cache.seed(oldResponse);
        const replacement = response({ configUpdatedAt: 2 });
        cache.updateFromSource(replacement, 'poll');
        const accepted = cache.read();
        expect(accepted).not.toBe(replacement);
        expect(accepted).toEqual({
          ...replacement,
          _origin: 'poll',
          fetchedAt: 1_000,
        });
        const error = new Error('replacement outage');
        cache.fail(error);
        vi.setSystemTime(1_050);
        if (staleIfErrorMs === 0) {
          expect(() => cache.read()).toThrow(error);
        }

        cache.updateFromSource(oldResponse, 'stream');
        expect(cache.ageMs).toBe(0);
        expect(cache.read()).toBe(accepted);
        expect(oldResponse._origin).toBe('bundled');
        vi.setSystemTime(1_101 + staleIfErrorMs);
        expect(cache.read()).toBe(accepted);
        expect(cache.tryConfirm(replacement)).toBe(true);
        expect(cache.ageMs).toBe(0);
        expect(cache.read()).toBe(accepted);
      });
    });
  });
});

describe('DatafileCache snapshot tags', () => {
  const A = 'v2:4A4Zw3Q380YOhNM2kRp4IA';
  const B = 'v2:bIu4c6qdiN73ker1qeK1ww';
  const primed = (overrides = {}) => ({
    projectId: 'prj_test',
    environment: 'production',
    revision: 8,
    snapshotTag: A,
    ...overrides,
  });
  function cacheWith(overrides: Partial<DatafileInput>) {
    const cache = new DatafileCache(unexpectedFetch);
    cache.seed({
      ...response({ revision: 8, ...overrides }),
      _origin: 'provided',
    });
    return cache;
  }

  it('exposes only a valid held tag', () => {
    expect(cacheWith({ snapshotTag: A }).snapshotTag).toBe(A);
    expect(cacheWith({ snapshotTag: 'v2:bad' }).snapshotTag).toBeUndefined();
    expect(cacheWith({}).snapshotTag).toBeUndefined();
  });

  describe('confirmPrimed', () => {
    /** Held data carrying the tag of its actual content. */
    async function verifiedCache(overrides: Partial<DatafileInput> = {}) {
      const data = response({ revision: 8, ...overrides });
      const tag = await computeSnapshotTag(data);
      const cache = new DatafileCache(unexpectedFetch);
      cache.seed({ ...data, snapshotTag: tag, _origin: 'provided' });
      return { cache, tag };
    }

    it('confirms an exact identity, revision and tag match', async () => {
      const { cache, tag } = await verifiedCache();
      expect(await cache.confirmPrimed(primed({ snapshotTag: tag }))).toBe(
        'confirmed',
      );
      expect(cache.ageMs).toBeLessThan(1000);
    });

    it.each([
      ['another tag', { snapshotTag: B }],
      ['no tag', { snapshotTag: undefined }],
      ['an empty tag', { snapshotTag: '' }],
      ['another project', { projectId: 'prj_other' }],
      ['another environment', { environment: 'preview' }],
      ['a newer pod', { revision: 9 }],
      ['no revision', { revision: undefined }],
      ['revision zero', { revision: 0 }],
    ])('mismatches on %s', async (_kind, overrides) => {
      const { cache, tag } = await verifiedCache();
      expect(
        await cache.confirmPrimed(primed({ snapshotTag: tag, ...overrides })),
      ).toBe('mismatch');
    });

    it('mismatches when the held data has no tag or no data is held', async () => {
      expect(await cacheWith({}).confirmPrimed(primed())).toBe('mismatch');
      expect(
        await new DatafileCache(unexpectedFetch).confirmPrimed(primed()),
      ).toBe('mismatch');
    });

    it('keeps a pod behind the held revision unconfirmed and untouched', async () => {
      const cache = cacheWith({ revision: 9, snapshotTag: B });
      expect(await cache.confirmPrimed(primed())).toBe('behind');
      expect(cache.ageMs).toBe(Infinity);
      expect(cache.snapshotTag).toBe(B);
    });

    it('recomputes from the held contents even when the stored tag matches', async () => {
      const { cache, tag } = await verifiedCache({
        definitions: { a: { variants: [1] } } as never,
      });
      (cache.read()!.definitions as any).a.variants[0] = 2;
      expect(await cache.confirmPrimed(primed({ snapshotTag: tag }))).toBe(
        'mismatch',
      );
      expect(cache.ageMs).toBe(Infinity);
    });

    it('mismatches without hashing legacy data that has no tag', async () => {
      const digest = vi.spyOn(crypto.subtle, 'digest');
      expect(await cacheWith({}).confirmPrimed(primed())).toBe('mismatch');
      expect(digest).not.toHaveBeenCalled();
      digest.mockRestore();
    });

    it('mismatches when the digest fails', async () => {
      const { cache, tag } = await verifiedCache();
      const digest = vi
        .spyOn(crypto.subtle, 'digest')
        .mockRejectedValue(new Error('no digest'));
      expect(await cache.confirmPrimed(primed({ snapshotTag: tag }))).toBe(
        'mismatch',
      );
      digest.mockRestore();
    });

    it('reports a replaced cache entry as changed and never confirms it', async () => {
      const { cache, tag } = await verifiedCache();
      const pending = cache.confirmPrimed(primed({ snapshotTag: tag }));
      cache.seed({ ...response({ revision: 9 }), _origin: 'provided' });
      expect(await pending).toBe('changed');
      expect(cache.ageMs).toBe(Infinity);
    });

    it('reports a connection that ended during the digest as stale', async () => {
      const { cache, tag } = await verifiedCache();
      let current = true;
      const pending = cache.confirmPrimed(
        primed({ snapshotTag: tag }),
        () => current,
      );
      current = false;
      expect(await pending).toBe('stale');
      expect(cache.ageMs).toBe(Infinity);
    });
  });

  describe('same-tag healing', () => {
    it('replaces mutated contents with a verified same-revision full, at the same tag and timestamp', async () => {
      const data = response({
        revision: 8,
        definitions: { a: { variants: [1] } } as never,
      });
      const tag = await computeSnapshotTag(data);
      const fresh = JSON.parse(JSON.stringify(data));
      const cache = new DatafileCache(unexpectedFetch);
      cache.seed({
        ...JSON.parse(JSON.stringify(data)),
        snapshotTag: tag,
        _origin: 'provided',
      });
      (cache.read()!.definitions as any).a.variants[0] = 2;
      expect(
        cache.applyFromSource({ ...fresh, snapshotTag: tag }, 'stream'),
      ).toBe(true);
      expect(cache.read()!.definitions).toEqual(data.definitions);
      expect(await cache.confirmPrimed({ ...data, snapshotTag: tag })).toBe(
        'confirmed',
      );
    });
  });

  describe('updateFromSource tag corrections', () => {
    it('accepts a changed tag for the same revision at an equal configUpdatedAt', () => {
      const cache = cacheWith({
        snapshotTag: A,
        definitions: { a: 1 } as never,
      });
      cache.updateFromSource(
        response({
          revision: 8,
          snapshotTag: B,
          definitions: { a: 2 } as never,
        }),
        'stream',
      );
      expect(cache.read()).toMatchObject({
        snapshotTag: B,
        definitions: { a: 2 },
      });
    });

    it('accepts a first tag for the same revision', () => {
      const cache = cacheWith({});
      cache.updateFromSource(response({ revision: 8, snapshotTag: A }), 'poll');
      expect(cache.snapshotTag).toBe(A);
    });

    it.each([
      ['no tag', { revision: 8 }],
      ['an invalid tag', { revision: 8, snapshotTag: 'v2:bad' }],
      ['an older revision', { revision: 7, snapshotTag: B }],
      [
        'a newer revision at an older configUpdatedAt',
        { revision: 9, snapshotTag: B, configUpdatedAt: 0 },
      ],
      [
        'an older configUpdatedAt',
        { revision: 8, snapshotTag: B, configUpdatedAt: 0 },
      ],
      ['a missing revision', { snapshotTag: B }],
    ])('keeps the held data and tag for %s', (_kind, incoming) => {
      const cache = cacheWith({
        snapshotTag: A,
        definitions: { a: 1 } as never,
      });
      cache.updateFromSource(response(incoming), 'stream');
      expect(cache.read()).toMatchObject({
        snapshotTag: A,
        definitions: { a: 1 },
        revision: 8,
      });
    });

    it('does not treat revision zero as a correction', () => {
      const cache = cacheWith({ revision: 0, snapshotTag: A });
      cache.updateFromSource(
        response({ revision: 0, snapshotTag: B }),
        'stream',
      );
      expect(cache.snapshotTag).toBe(A);
    });

    it('still replaces data of another identity with its own tag', () => {
      const cache = cacheWith({ snapshotTag: A });
      cache.updateFromSource(
        response({ projectId: 'prj_other', revision: 1, snapshotTag: B }),
        'stream',
      );
      expect(cache.read()).toMatchObject({
        projectId: 'prj_other',
        snapshotTag: B,
      });
    });
  });

  describe('updateFromSource snapshot protection', () => {
    const T = 1000;
    it.each([
      ['a missing configUpdatedAt', { configUpdatedAt: undefined }],
      ['a newer configUpdatedAt', { configUpdatedAt: T + 500 }],
    ])('keeps a higher tagged revision against a lower one with %s', (_k, extra) => {
      const cache = cacheWith({
        revision: 9,
        snapshotTag: A,
        configUpdatedAt: T,
      });
      const resolved = cache.applyFromSource(
        response({ revision: 8, snapshotTag: B, ...extra } as never),
        'stream',
      );
      expect(resolved).toBe(false);
      expect(cache.revision).toBe(9);
      expect(cache.snapshotTag).toBe(A);
      expect(cache.ageMs).toBe(Infinity);
    });

    it('protects a held tag against a lower untagged revision (polling)', () => {
      const cache = cacheWith({
        revision: 9,
        snapshotTag: A,
        configUpdatedAt: T,
      });
      cache.applyFromSource(
        response({ revision: 8, configUpdatedAt: T + 500 }),
        'fetched',
      );
      expect(cache.revision).toBe(9);
      expect(cache.snapshotTag).toBe(A);
    });

    it('keeps legacy-only timestamp semantics for lower untagged revisions', () => {
      const cache = cacheWith({ revision: 9, configUpdatedAt: T });
      cache.applyFromSource(
        response({ revision: 8, configUpdatedAt: T + 500 }),
        'fetched',
      );
      expect(cache.revision).toBe(8);
    });

    it('reports a same-revision tag mismatch at an older timestamp as unresolved, unconfirmed', () => {
      const cache = cacheWith({ snapshotTag: A, configUpdatedAt: T });
      const resolved = cache.applyFromSource(
        response({ revision: 8, snapshotTag: B, configUpdatedAt: T - 1 }),
        'stream',
      );
      expect(resolved).toBe(false);
      expect(cache.snapshotTag).toBe(A);
      expect(cache.ageMs).toBe(Infinity);
    });

    it('resolves a legitimate equal-timestamp correction as stored', () => {
      const cache = cacheWith({ snapshotTag: A, configUpdatedAt: T });
      expect(
        cache.applyFromSource(
          response({ revision: 8, snapshotTag: B, configUpdatedAt: T }),
          'stream',
        ),
      ).toBe(true);
      expect(cache.snapshotTag).toBe(B);
    });

    it('resolves and confirms an exact duplicate', () => {
      const cache = cacheWith({ snapshotTag: A, configUpdatedAt: T });
      expect(
        cache.applyFromSource(
          response({ revision: 8, snapshotTag: A, configUpdatedAt: T }),
          'stream',
        ),
      ).toBe(true);
      expect(cache.ageMs).not.toBe(Infinity);
    });

    it('resolves an untagged full from a legacy server', () => {
      const cache = cacheWith({ snapshotTag: A, configUpdatedAt: T });
      expect(
        cache.applyFromSource(
          response({ revision: 8, configUpdatedAt: T - 1 }),
          'stream',
        ),
      ).toBe(true);
    });

    it('does not resolve or confirm a lower untagged revision against a held tag', () => {
      const cache = cacheWith({
        revision: 9,
        snapshotTag: A,
        configUpdatedAt: T,
      });
      expect(cache.applyFromSource(response({ revision: 8 }), 'stream')).toBe(
        false,
      );
      expect(cache.revision).toBe(9);
      expect(cache.ageMs).toBe(Infinity);
    });

    it('does not confirm a tagged newer revision rejected by the freshness guard', () => {
      const cache = cacheWith({
        revision: 8,
        snapshotTag: A,
        configUpdatedAt: T,
      });
      expect(
        cache.applyFromSource(
          response({ revision: 9, snapshotTag: B, configUpdatedAt: T - 1 }),
          'stream',
        ),
      ).toBe(false);
      expect(cache.revision).toBe(8);
      expect(cache.snapshotTag).toBe(A);
      expect(cache.ageMs).toBe(Infinity);
    });
  });
});

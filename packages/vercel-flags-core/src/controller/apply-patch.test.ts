import { describe, expect, it } from 'vitest';
import {
  applyDatafilePatch,
  PatchError,
  type PatchMessage,
} from './apply-patch';

const base = {
  projectId: 'prj_1',
  environment: 'production',
  revision: 1,
  configUpdatedAt: 100,
  definitions: { a: { v: 1 }, b: { v: 2 } },
  segments: { s1: { id: 's1' } },
  note: 'x',
};

function patch(data: PatchMessage['data'], revision = 2): PatchMessage {
  return {
    type: 'patch',
    projectId: 'prj_1',
    environment: 'production',
    baseRevision: 1,
    revision,
    data,
  };
}

describe('applyDatafilePatch', () => {
  it('applies set, adding and replacing top-level keys', () => {
    const result = applyDatafilePatch(
      base,
      patch({
        set: { revision: 2, configUpdatedAt: 200, note: 'y', extra: 1 },
      }),
    );
    expect(result).toMatchObject({
      revision: 2,
      configUpdatedAt: 200,
      note: 'y',
      extra: 1,
    });
    expect(result.definitions).toBe(base.definitions);
  });

  it('applies unset and ignores missing keys', () => {
    const result = applyDatafilePatch(
      base,
      patch({ set: { revision: 2 }, unset: ['note', 'missing'] }),
    );
    expect('note' in result).toBe(false);
    expect(result.segments).toEqual(base.segments);
  });

  it('applies merge set and unset with whole-value replacement', () => {
    const result = applyDatafilePatch(
      base,
      patch({
        set: { revision: 2 },
        merge: {
          definitions: {
            set: { a: { w: 9 }, c: { v: 3 } },
            unset: ['b', 'nope'],
          },
        },
      }),
    );
    expect(result.definitions).toEqual({ a: { w: 9 }, c: { v: 3 } });
    expect(result.segments).toBe(base.segments);
  });

  it('applies set, then unset, then merge', () => {
    const result = applyDatafilePatch(
      base,
      patch({
        set: { revision: 2, extra: { k: 1 } },
        unset: ['extra'],
        merge: { definitions: { set: { z: 1 } } },
      }),
    );
    expect('extra' in result).toBe(false);
    // set replaces definitions, merge then applies to the replacement
    const replaced = applyDatafilePatch(
      base,
      patch({
        set: { revision: 2, definitions: { only: 1 } },
        merge: { definitions: { set: { z: 1 }, unset: ['only'] } },
      }),
    );
    expect(replaced.definitions).toEqual({ z: 1 });
    // unset then merge on the same key throws
    expect(() =>
      applyDatafilePatch(
        base,
        patch({
          set: { revision: 2 },
          unset: ['definitions'],
          merge: { definitions: { set: { z: 1 } } },
        }),
      ),
    ).toThrow(PatchError);
  });

  it('throws when merging into a missing or non-object key', () => {
    expect(() =>
      applyDatafilePatch(
        base,
        patch({ set: { revision: 2 }, merge: { nope: { set: { a: 1 } } } }),
      ),
    ).toThrow(PatchError);
    expect(() =>
      applyDatafilePatch(
        base,
        patch({ set: { revision: 2 }, merge: { note: { set: { a: 1 } } } }),
      ),
    ).toThrow(PatchError);
    expect(() =>
      applyDatafilePatch(
        { ...base, list: [1] },
        patch({ set: { revision: 2 }, merge: { list: { set: { a: 1 } } } }),
      ),
    ).toThrow(PatchError);
  });

  it('throws when the result revision is not the patch revision', () => {
    expect(() => applyDatafilePatch(base, patch({}))).toThrow(PatchError);
    expect(() =>
      applyDatafilePatch(base, patch({ set: { revision: 5 } })),
    ).toThrow(/revision/);
  });

  it('does not mutate base', () => {
    const snapshot = structuredClone(base);
    applyDatafilePatch(
      base,
      patch({
        set: { revision: 2 },
        unset: ['note'],
        merge: { definitions: { set: { a: 1 }, unset: ['b'] } },
      }),
    );
    expect(base).toEqual(snapshot);
  });

  it('does not mutate base when it throws', () => {
    const snapshot = structuredClone(base);
    expect(() =>
      applyDatafilePatch(
        base,
        patch({
          set: { revision: 2 },
          merge: {
            definitions: { set: { a: 1 } },
            note: { set: { a: 1 } },
          },
        }),
      ),
    ).toThrow(PatchError);
    expect(base).toEqual(snapshot);
  });

  it('treats keys like __proto__ as plain own keys', () => {
    const data = JSON.parse(
      '{"set":{"revision":2,"__proto__":{"evil":1}},"merge":{"definitions":{"set":{"__proto__":{"evil":2},"constructor":3}}}}',
    ) as PatchMessage['data'];
    const result = applyDatafilePatch(base, patch(data)) as Record<
      string,
      unknown
    >;

    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(result.evil).toBeUndefined();
    expect(Object.keys(result)).toContain('__proto__');
    expect(Object.getOwnPropertyDescriptor(result, '__proto__')?.value).toEqual(
      { evil: 1 },
    );
    const definitions = result.definitions as Record<string, unknown>;
    expect(Object.getPrototypeOf(definitions)).toBe(Object.prototype);
    expect(definitions.constructor).toBe(3);
    expect(Object.keys(definitions)).toContain('__proto__');
    expect(({} as Record<string, unknown>).evil).toBeUndefined();
  });

  it('does not merge into an inherited key', () => {
    expect(() =>
      applyDatafilePatch(
        base,
        patch({
          set: { revision: 2 },
          merge: { constructor: { set: { a: 1 } } },
        }),
      ),
    ).toThrow(PatchError);
  });

  it.each([
    ['set is a string', { set: 'xy' }],
    ['set is an array', { set: [1] }],
    ['unset is a string', { unset: 'ab' }],
    ['unset has non-strings', { unset: [1] }],
    ['merge is an array', { merge: [] }],
    ['merge change is null', { merge: { definitions: null } }],
    ['merge set is a string', { merge: { definitions: { set: 'ab' } } }],
    ['merge unset is a string', { merge: { definitions: { unset: 'ab' } } }],
  ])('rejects a malformed patch: %s', (_name, data) => {
    const snapshot = structuredClone(base);
    expect(() =>
      applyDatafilePatch(
        base,
        patch({
          set: { revision: 2 },
          ...data,
        } as unknown as PatchMessage['data']),
      ),
    ).toThrow(PatchError);
    expect(base).toEqual(snapshot);
  });
});

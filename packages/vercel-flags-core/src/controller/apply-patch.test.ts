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
});

import { describe, expect, it, vi } from 'vitest';
import fixture from '../controller/__fixtures__/snapshot-tags.json';
import { DatafileCache } from '../controller/datafile-cache';
import {
  canonicalSnapshotContent,
  claimsSnapshotTagV2,
  computeSnapshotTag,
  grantsSnapshotTags,
  isSnapshotTag,
  verifySnapshotCandidate,
  verifyTransportSnapshot,
} from './snapshot-tag';

const edge = JSON.parse(fixture.edge.body);

describe('canonical content and tags', () => {
  it('canonicalizes both edge bodies to the shared canonical form', () => {
    expect(canonicalSnapshotContent(edge)).toBe(fixture.edge.canonical);
    expect(
      canonicalSnapshotContent(JSON.parse(fixture.edgeShuffled.body)),
    ).toBe(fixture.edge.canonical);
    // Raw U+2028/U+2029 and the precomposed U+FB33 survive untouched.
    expect(fixture.edge.canonical).toContain('\u2028');
    expect(fixture.edge.canonical).toContain('\u2029');
    expect(fixture.edge.canonical).toContain('\ufb33');
    expect(fixture.edge.canonical).not.toContain('\u05d3\u05bc\u05c1');
  });

  it('computes the shared tags and lets a nested change differ', async () => {
    expect(await computeSnapshotTag(edge)).toBe(fixture.edge.tag);
    expect(
      await computeSnapshotTag(JSON.parse(fixture.edgeShuffled.body)),
    ).toBe(fixture.edgeShuffled.tag);
    const nested = JSON.parse(fixture.edgeNestedChanged.body);
    expect(await computeSnapshotTag(nested)).toBe(
      fixture.edgeNestedChanged.tag,
    );
    expect(fixture.edgeNestedChanged.tag).not.toBe(fixture.edge.tag);
  });

  it('excludes only the four root properties and keeps nested ones', async () => {
    const base = { projectId: 'p', digest: 'd', nested: { snapshotTag: 'x' } };
    const tag = await computeSnapshotTag(base);
    for (const key of ['snapshotTag', 'fetchedAt', '_origin', 'metrics']) {
      expect(await computeSnapshotTag({ ...base, [key]: 1 })).toBe(tag);
    }
    expect(await computeSnapshotTag({ ...base, digest: 'e' })).not.toBe(tag);
    expect(await computeSnapshotTag({ ...base, extra: 1 })).not.toBe(tag);
    expect(
      await computeSnapshotTag({ ...base, nested: { snapshotTag: 'y' } }),
    ).not.toBe(tag);
    expect(await computeSnapshotTag({ ...base, revision: 2 })).not.toBe(tag);
  });

  it('preserves a literal __proto__ property in the canonical content', () => {
    const text = '{"__proto__":{"kept":true}}';
    expect(canonicalSnapshotContent(JSON.parse(text))).toBe(text);
  });

  it('does not normalize Unicode', async () => {
    expect(await computeSnapshotTag({ a: '\ufb33' })).not.toBe(
      await computeSnapshotTag({ a: '\u05d3\u05bc\u05c1' }),
    );
    expect(await computeSnapshotTag({ a: '\u00e9' })).not.toBe(
      await computeSnapshotTag({ a: 'e\u0301' }),
    );
  });

  it('produces a valid v2 tag', async () => {
    expect(isSnapshotTag(await computeSnapshotTag({}))).toBe(true);
    for (const bad of [
      'v1:4A4Zw3Q380YOhNM2kRp4IA',
      'v2:short',
      `v2:${'A'.repeat(23)}`,
      'v2:4A4Zw3Q380YOhNM2kRp4I=',
      8,
      undefined,
    ]) {
      expect(isSnapshotTag(bad)).toBe(false);
    }
  });

  it('rejects unsupported and malformed input', async () => {
    for (const text of fixture.invalid) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        continue; // Malformed JSON never reaches the hash.
      }
      await expect(computeSnapshotTag(parsed)).rejects.toThrow(TypeError);
      expect(await verifySnapshotCandidate(parsed, fixture.edge.tag)).toBe(
        false,
      );
    }
    await expect(computeSnapshotTag(null)).rejects.toThrow(TypeError);
    await expect(computeSnapshotTag([1])).rejects.toThrow(TypeError);
    await expect(computeSnapshotTag(new Date())).rejects.toThrow(TypeError);
    expect(
      await verifySnapshotCandidate(edge, 'v1:4A4Zw3Q380YOhNM2kRp4IA'),
    ).toBe(false);
  });
});

describe('capability and transport judgement', () => {
  it('grants only the exact v2 token', () => {
    expect(grantsSnapshotTags('snapshot-tag-v2')).toBe(true);
    expect(grantsSnapshotTags('a, snapshot-tag-v2')).toBe(true);
    expect(grantsSnapshotTags('snapshot-tag')).toBe(false);
    expect(grantsSnapshotTags('snapshot-tag-v2x')).toBe(false);
    expect(grantsSnapshotTags(null)).toBe(false);
  });

  it('only a claimed v2 tag is hashed; legacy data passes untouched', async () => {
    const digest = vi.spyOn(crypto.subtle, 'digest');
    const data = { projectId: 'p', snapshotTag: 'v2:AAAAAAAAAAAAAAAAAAAAAA' };
    for (const tag of [undefined, null, 'v1:4A4Zw3Q380YOhNM2kRp4IA', 'x']) {
      expect(claimsSnapshotTagV2(tag)).toBe(false);
      expect(await verifyTransportSnapshot(data, tag)).toEqual({
        state: 'untagged',
        data: { projectId: 'p' },
      });
    }
    expect(digest).not.toHaveBeenCalled();
    digest.mockRestore();
  });

  it('never trusts a tag inside the body', async () => {
    const content = { projectId: 'p' };
    const tag = await computeSnapshotTag(content);
    const result = await verifyTransportSnapshot(
      { ...content, snapshotTag: 'v2:AAAAAAAAAAAAAAAAAAAAAA' },
      tag,
    );
    expect(result).toEqual({
      state: 'verified',
      data: { ...content, snapshotTag: tag },
    });
    expect(
      (
        await verifyTransportSnapshot(
          { ...content, snapshotTag: tag },
          'v2:AAAAAAAAAAAAAAAAAAAAAA',
        )
      ).state,
    ).toBe('corrupt');
  });
});

describe('verifySnapshotCandidate with reconstructed results', () => {
  const rev7 = JSON.parse(fixture.rev7.body);
  /** rev8 rebuilt by hand from rev7, the way a later patch would. */
  const reconstruct = () => {
    const next = structuredClone(rev7);
    next.revision = 8;
    next.configUpdatedAt = 1766300060000;
    next.definitions.checkout.variants = [true, false];
    delete next.definitions.legacy;
    next.definitions['new-flag'] = { variants: ['a'] };
    return next;
  };
  const rev8Tag = fixture.rev8.tag;

  it('passes a correctly reconstructed result', async () => {
    expect(await computeSnapshotTag(JSON.parse(fixture.rev8.body))).toBe(
      rev8Tag,
    );
    expect(await verifySnapshotCandidate(reconstruct(), rev8Tag)).toBe(true);
  });

  it('hashes the actual content even if the candidate carries the matching tag', async () => {
    const wrong = reconstruct();
    wrong.definitions['new-flag'] = { variants: ['evil'] };
    expect(
      await verifySnapshotCandidate(
        { ...wrong, snapshotTag: rev8Tag },
        rev8Tag,
      ),
    ).toBe(false);
  });

  it('fails a stale target', async () => {
    expect(await verifySnapshotCandidate(rev7, rev8Tag)).toBe(false);
    expect(
      await verifySnapshotCandidate({ ...rev7, snapshotTag: rev8Tag }, rev8Tag),
    ).toBe(false);
  });

  it('keeps failing candidates out of the cache when the check gates publication', async () => {
    const cache = new DatafileCache(async () => {
      throw new Error('unexpected fetch');
    });
    cache.seed({
      ...structuredClone(rev7),
      snapshotTag: fixture.rev7.tag,
      _origin: 'stream',
    });
    const publish = async (candidate: object) => {
      if (await verifySnapshotCandidate(candidate, rev8Tag)) {
        cache.applyFromSource(
          { ...candidate, snapshotTag: rev8Tag } as never,
          'stream',
        );
      }
    };
    const wrong = reconstruct();
    wrong.definitions['new-flag'] = { variants: ['evil'] };
    await publish({ ...wrong, snapshotTag: rev8Tag });
    await publish(rev7);
    expect(cache.revision).toBe(7);
    expect(cache.snapshotTag).toBe(fixture.rev7.tag);

    await publish(reconstruct());
    expect(cache.revision).toBe(8);
    expect(cache.snapshotTag).toBe(rev8Tag);
  });
});

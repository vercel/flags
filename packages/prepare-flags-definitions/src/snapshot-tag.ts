import { createHash } from 'node:crypto';
import canonicalize from 'canonicalize';

const SNAPSHOT_TAG_REGEX = /^v2:[A-Za-z0-9_-]{22}$/;
/** Root properties that never take part in the tag. Nested ones always do. */
const EXCLUDED_ROOT_KEYS = ['snapshotTag', 'fetchedAt', '_origin', 'metrics'];

export function isSnapshotTag(value: unknown): value is string {
  return typeof value === 'string' && SNAPSHOT_TAG_REGEX.test(value);
}

/**
 * `v2:` plus the unpadded base64url of the first 16 bytes of the SHA-256 of
 * the UTF-8 RFC 8785 (JCS) form of the object without its root properties
 * `snapshotTag`, `fetchedAt`, `_origin` and `metrics`. Throws on anything
 * that is not a JSON object. Mirrors `@vercel/flags-core`.
 */
export function computeSnapshotTag(content: unknown): string {
  if (
    typeof content !== 'object' ||
    content === null ||
    Array.isArray(content)
  ) {
    throw new TypeError('snapshot content must be a JSON object');
  }
  const filtered: Record<string, unknown> = Object.create(null);
  for (const [key, value] of Object.entries(content)) {
    if (!EXCLUDED_ROOT_KEYS.includes(key)) {
      filtered[key] = value;
    }
  }
  const canonical = canonicalize(filtered);
  if (typeof canonical !== 'string') {
    throw new TypeError('snapshot content is not canonicalizable');
  }
  const digest = createHash('sha256').update(canonical, 'utf8').digest();
  return `v2:${digest.subarray(0, 16).toString('base64url')}`;
}

/** Whether the content hashes to the tag; the tag the content carries is ignored. */
export function verifySnapshotCandidate(
  content: unknown,
  expectedTag: unknown,
): boolean {
  if (!isSnapshotTag(expectedTag)) {
    return false;
  }
  try {
    return computeSnapshotTag(content) === expectedTag;
  } catch {
    return false;
  }
}

import canonicalize from 'canonicalize';

/** Request header carrying the tag of the datafile response, and of the held data on streams. */
export const SNAPSHOT_TAG_HEADER = 'x-vercel-flags-snapshot-tag';
/** Request header announcing stream capabilities; the response echoes the granted ones. */
export const STREAM_CAPABILITIES_HEADER = 'x-vercel-flags-stream-capabilities';
/** Exact capability token. Older tokens (like `snapshot-tag`) are legacy and never grant v2. */
export const SNAPSHOT_TAG_CAPABILITY = 'snapshot-tag-v2';

const SNAPSHOT_TAG_REGEX = /^v2:[A-Za-z0-9_-]{22}$/;
const SNAPSHOT_TAG_PREFIX = 'v2:';

/** Root properties that never take part in the tag. Nested ones always do. */
const EXCLUDED_ROOT_KEYS = ['snapshotTag', 'fetchedAt', '_origin', 'metrics'];

/** Whether a value has the shape of a v2 snapshot tag. */
export function isSnapshotTag(value: unknown): value is string {
  return typeof value === 'string' && SNAPSHOT_TAG_REGEX.test(value);
}

/**
 * Whether a transport tag claims to be a v2 tag, valid or not. A claimed but
 * malformed v2 tag is corrupt, not legacy; anything else (absent, `v1:`...) is
 * legacy.
 */
export function claimsSnapshotTagV2(value: unknown): boolean {
  return typeof value === 'string' && value.startsWith(SNAPSHOT_TAG_PREFIX);
}

/** Whether a capabilities header value grants the v2 snapshot tag capability. */
export function grantsSnapshotTags(
  headerValue: string | null | undefined,
): boolean {
  return (headerValue ?? '')
    .split(',')
    .some((token) => token.trim() === SNAPSHOT_TAG_CAPABILITY);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * The RFC 8785 (JCS) form of the filtered response object: the root
 * properties `snapshotTag`, `fetchedAt`, `_origin` and `metrics` are dropped,
 * everything else (nested names, unknown fields, identity, revision) is kept.
 * No Unicode normalization is applied. Throws on anything that is not a JSON
 * object.
 */
export function canonicalSnapshotContent(candidate: unknown): string {
  if (!isPlainObject(candidate)) {
    throw new TypeError('snapshot content must be a JSON object');
  }
  const filtered: Record<string, unknown> = Object.create(null);
  for (const key of Object.keys(candidate)) {
    if (!EXCLUDED_ROOT_KEYS.includes(key)) {
      filtered[key] = candidate[key];
    }
  }
  const canonical = canonicalize(filtered);
  if (typeof canonical !== 'string') {
    throw new TypeError('snapshot content is not canonicalizable');
  }
  return canonical;
}

async function tagOfCanonical(canonical: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(canonical),
  );
  return `${SNAPSHOT_TAG_PREFIX}${toBase64Url(new Uint8Array(digest).subarray(0, 16))}`;
}

/**
 * Computes the tag of the content: `v2:` plus the unpadded base64url of the
 * first 16 bytes of the SHA-256 of the UTF-8 canonical content. Uses the
 * standard `crypto.subtle`, so it runs on Node, Edge and in browsers.
 */
export async function computeSnapshotTag(candidate: unknown): Promise<string> {
  return tagOfCanonical(canonicalSnapshotContent(candidate));
}

/**
 * Whether the actual content of `candidate` hashes to `expectedTag`. The tag
 * the candidate itself carries is ignored, so a copied expected tag proves
 * nothing. Malformed expectations and unsupported content are a plain `false`;
 * only an unavailable digest implementation rejects.
 */
export async function verifySnapshotCandidate(
  candidate: unknown,
  expectedTag: unknown,
): Promise<boolean> {
  if (!isSnapshotTag(expectedTag) || !isPlainObject(candidate)) {
    return false;
  }
  let canonical: string;
  try {
    canonical = canonicalSnapshotContent(candidate);
  } catch {
    return false;
  }
  return (await tagOfCanonical(canonical)) === expectedTag;
}

export type TransportSnapshot<T> =
  | { state: 'untagged'; data: T }
  | { state: 'verified'; data: T }
  | { state: 'corrupt'; reason: string };

/**
 * Judges data that arrived with a transport tag (outside the body). A tag in
 * the body is never trusted and is dropped. Legacy data (absent or non-v2 tag) passes untouched and is not hashed. A claimed v2 tag has to
 * match the content, otherwise the snapshot is corrupt: the tag is never
 * stripped to store the data anyway.
 */
export async function verifyTransportSnapshot<
  T extends { snapshotTag?: string },
>(data: T, transportTag: unknown): Promise<TransportSnapshot<T>> {
  if (!isPlainObject(data)) {
    return { state: 'corrupt', reason: 'snapshot must be a JSON object' };
  }
  const { snapshotTag: _bodyTag, ...rest } = data;
  if (!claimsSnapshotTagV2(transportTag)) {
    return { state: 'untagged', data: rest as T };
  }
  if (!isSnapshotTag(transportTag)) {
    return { state: 'corrupt', reason: 'malformed snapshot tag' };
  }
  const tagged = { ...rest, snapshotTag: transportTag } as T;
  if (!(await verifySnapshotCandidate(tagged, transportTag))) {
    return { state: 'corrupt', reason: 'snapshot tag does not match content' };
  }
  return { state: 'verified', data: tagged };
}

/** A tagged snapshot whose content does not match its tag. */
export class SnapshotIntegrityError extends Error {
  constructor(reason: string) {
    super(`@vercel/flags-core: Rejected corrupt snapshot: ${reason}`);
    this.name = 'SnapshotIntegrityError';
  }
}

/** Request header carrying the tag of the datafile response, and of the held data on streams. */
export const SNAPSHOT_TAG_HEADER = 'x-vercel-flags-snapshot-tag';
/** Request header announcing stream capabilities; the response echoes the granted ones. */
export const STREAM_CAPABILITIES_HEADER = 'x-vercel-flags-stream-capabilities';
export const SNAPSHOT_TAG_CAPABILITY = 'snapshot-tag';

const SNAPSHOT_TAG_REGEX = /^v1:[A-Za-z0-9_-]{22}$/;

/**
 * Whether a value has the shape of a server-issued snapshot tag. The tag is
 * opaque: it is only ever compared as a string, never recomputed.
 */
export function isSnapshotTag(value: unknown): value is string {
  return typeof value === 'string' && SNAPSHOT_TAG_REGEX.test(value);
}

/**
 * Returns `data` carrying only the transport's snapshot tag. A tag inside the
 * body is never trusted, so a stale or forged one is removed.
 */
export function withTransportSnapshotTag<T extends { snapshotTag?: string }>(
  data: T,
  transportTag: unknown,
): T {
  const { snapshotTag: _bodyTag, ...rest } = data;
  if (isSnapshotTag(transportTag)) {
    return { ...rest, snapshotTag: transportTag } as T;
  }
  return rest as T;
}

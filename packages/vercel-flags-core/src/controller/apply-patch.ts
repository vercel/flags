import type { BundledDefinitions } from '../types';

export type DatafilePatchData = {
  set?: Record<string, unknown>;
  unset?: string[];
  merge?: Record<string, { set?: Record<string, unknown>; unset?: string[] }>;
};

/** A stream message that turns revision `baseRevision` into `revision`. */
export type PatchMessage = {
  type: 'patch';
  projectId: string;
  environment: string;
  baseRevision: number;
  revision: number;
  data: DatafilePatchData;
};

export class PatchError extends Error {
  constructor(message: string) {
    super(`patch: ${message}`);
    this.name = 'PatchError';
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Applies a stream patch to a datafile and returns a new datafile. Order:
 * `set`, then `unset`, then `merge` (children are replaced, never deep merged).
 * `base` is never mutated; only changed top-level keys and children are cloned.
 * Throws a `PatchError` when the patch does not fit `base`.
 */
export function applyDatafilePatch<T extends object = BundledDefinitions>(
  base: T,
  patch: PatchMessage,
): T {
  const data = patch.data;
  if (!isPlainObject(data)) {
    throw new PatchError('data is not an object');
  }
  const result = { ...base } as Record<string, unknown>;

  for (const [key, value] of Object.entries(data.set ?? {})) {
    result[key] = value;
  }

  for (const key of data.unset ?? []) {
    delete result[key];
  }

  for (const [key, change] of Object.entries(data.merge ?? {})) {
    const current = result[key];
    if (!isPlainObject(current)) {
      throw new PatchError(`cannot merge into "${key}": not an object`);
    }
    const next: Record<string, unknown> = { ...current };
    for (const [child, value] of Object.entries(change?.set ?? {})) {
      next[child] = value;
    }
    for (const child of change?.unset ?? []) {
      delete next[child];
    }
    result[key] = next;
  }

  if (result.revision !== patch.revision) {
    throw new PatchError(
      `result revision ${String(result.revision)} does not match ${patch.revision}`,
    );
  }
  return result as T;
}

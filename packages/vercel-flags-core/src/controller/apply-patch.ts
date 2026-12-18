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

function hasOwn(object: object, key: string): boolean {
  return Object.hasOwn(object, key);
}

/**
 * Sets an own property, also for keys like `__proto__` that a plain
 * assignment would turn into a prototype change. `JSON.parse` makes such keys
 * own properties of the datafile, and a flag can have any slug.
 */
function setOwn(target: Record<string, unknown>, key: string, value: unknown) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function assertRecord(value: unknown, what: string): Record<string, unknown> {
  if (value === undefined) return {};
  if (!isPlainObject(value)) throw new PatchError(`${what} is not an object`);
  return value;
}

function assertKeys(value: unknown, what: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.some((key) => typeof key !== 'string')) {
    throw new PatchError(`${what} is not a list of keys`);
  }
  return value;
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
  // Validate the whole patch first: it is applied completely or not at all.
  const set = assertRecord(data.set, 'set');
  const unset = assertKeys(data.unset, 'unset');
  const merge = assertRecord(data.merge, 'merge');
  const changes = Object.entries(merge).map(([key, change]) => {
    const parts = assertRecord(change, `merge "${key}"`);
    return [
      key,
      assertRecord(parts.set, `merge "${key}" set`),
      assertKeys(parts.unset, `merge "${key}" unset`),
    ] as const;
  });

  const result = { ...base } as Record<string, unknown>;

  for (const [key, value] of Object.entries(set)) {
    setOwn(result, key, value);
  }

  for (const key of unset) {
    delete result[key];
  }

  for (const [key, childSet, childUnset] of changes) {
    const current = hasOwn(result, key) ? result[key] : undefined;
    if (!isPlainObject(current)) {
      throw new PatchError(`cannot merge into "${key}": not an object`);
    }
    const next: Record<string, unknown> = { ...current };
    for (const [child, value] of Object.entries(childSet)) {
      setOwn(next, child, value);
    }
    for (const child of childUnset) {
      delete next[child];
    }
    setOwn(result, key, next);
  }

  if (result.revision !== patch.revision) {
    throw new PatchError(
      `result revision ${String(result.revision)} does not match ${patch.revision}`,
    );
  }
  return result as T;
}
